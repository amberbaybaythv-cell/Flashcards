import { h, clear, confirmDialog, modal, toast, cardsWord, field, fold, store, promptDialog } from '../ui.js';
import { pickImage, toBlob, readClipboardImage } from '../lib/clip.js';
import { api } from '../api.js';
import { state, refreshTree, go, watchQueue, openTopicForm } from '../app.js';
import { openStudyLauncher } from './launcher.js';
import { openBulkImport } from './importer.js';
import { statsSection } from './stats.js';
import { speak, speechSupported } from '../lib/speech.js';

const BOX_COLORS = ['b1', 'b2', 'b3', 'b4', 'b5'];

export async function renderTopic({ main, id }) {
  const topic = await api.topic(id);
  const lang = topic.module.term_lang;
  let cards = await api.cards(id);
  let info = await api.blocks(id); // блоки темы со статистикой; управлять ими можно только здесь, на странице открытой темы
  let blockFilter = String(store.get(`blockFilter:${id}`, 'all')); // 'all' | 'none' | id блока
  const selected = new Set(); // выбранные карточки (режим выбора включается долгим нажатием)
  const bulkHolder = h('div');
  const head = h('div'), body = h('div'), statsHolder = h('div');
  main.append(head, body, statsHolder);

  const onChanged = () => { if (document.body.contains(main)) reload(); };
  window.addEventListener('cards-changed', onChanged);

  async function reload() {
    [cards, info] = await Promise.all([api.cards(id), api.blocks(id)]);
    const present = new Set(cards.map((c) => c.id));
    for (const sid of [...selected]) if (!present.has(sid)) selected.delete(sid);
    if (!['all', 'none'].includes(blockFilter) && !info.blocks.some((b) => String(b.id) === blockFilter)) blockFilter = 'all'; // выбранный блок удалён
    await refreshTree();
    draw();
  }

  async function drawStats() {
    clear(statsHolder);
    if (!cards.length) return;
    statsHolder.append(statsSection('Статистика темы', 'topic', await api.stats('topic', id), { onBlock: setFilter }));
  }

  function mediaDialog(card) {
    let cleanup = () => {};
    modal(`Фото: ${card.term}`, (close) => {
      const cur = { ...card };
      const imgBox = h('div', { class: 'media-preview' });
      const creditLine = h('p', { class: 'small muted' });
      const status = h('p', { class: 'muted small', 'aria-live': 'polite' });
      const ipaIn = h('input', { type: 'text', value: cur.ipa || '', placeholder: '/ˈæp.əl/' });
      const genBtn = h('button', { class: 'btn primary' });
      const promptIn = h('textarea', { rows: 3, class: 'mono', 'aria-label': 'Запрос для ИИ' });
      api.imagePrompt(card.id).then((r) => { promptIn.value = r.prompt; }).catch(() => {});

      const sideBox = h('div', { class: 'stack tight' });
      const drawSide = () => {
        const side = cur.image_side === 'term' ? 'term' : 'definition';
        const btn = (value, label) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(side === value), onClick: () => { if (side !== value) run('Сохраняю…', () => api.setImageSide(card.id, value)); } }, label);
        clear(sideBox).append(
          h('span', { class: 'field-label' }, 'Где показывать картинку при изучении'),
          h('div', { class: 'row gap wrap' }, btn('definition', 'У определения'), btn('term', 'У термина')),
          h('p', { class: 'muted small' }, side === 'definition'
            ? 'Картинка видна вместе с определением. Термин остаётся без подсказки, а после ответа картинка помогает запомнить.'
            : 'Картинка видна вместе с термином и служит подсказкой к определению.'));
      };
      const drawImg = () => {
        drawSide();
        clear(imgBox).append(cur.image ? h('img', { src: cur.image, alt: `Картинка к «${cur.term}»` }) : h('p', { class: 'muted' }, 'Картинки пока нет'));
        const cr = cur.image_credit;
        clear(creditLine).append(...(cur.image && cr ? ['Фото: ', cr.text ? `${cr.text} · ` : '', cr.url ? h('a', { href: cr.url, target: '_blank', rel: 'noopener' }, cr.source || 'источник') : cr.source || ''] : []));
        genBtn.textContent = cur.image ? 'Пересоздать (ИИ)' : 'Сгенерировать (ИИ)';
      };
      const run = async (label, fn) => {
        status.textContent = label;
        try { Object.assign(cur, await fn()); drawImg(); ipaIn.value = cur.ipa || ''; status.textContent = ''; return true; }
        catch (e) { status.textContent = ''; toast(e.message, 'error'); return false; }
      };
      genBtn.addEventListener('click', () => run('Генерирую картинку, это может занять до минуты…', () => api.genImage(card.id, promptIn.value)));

      /* --- вставка из буфера, перетаскивание, файл --- */
      const addFound = (found) => run('Добавляю картинку…', async () => api.uploadImage(card.id, await toBlob(found)));
      const onPaste = (e) => {
        const found = pickImage(e.clipboardData);
        if (!found) return;
        const inField = e.target.matches?.('input, textarea');
        if (inField && !found.file && (e.clipboardData.getData('text/plain') || '').trim()) return; // обычная вставка текста в поле
        e.preventDefault();
        addFound(found);
      };
      document.addEventListener('paste', onPaste);
      cleanup = () => document.removeEventListener('paste', onPaste);

      const zone = h('div', {
        class: 'paste-zone', contenteditable: 'true', inputmode: 'none', tabindex: '0', spellcheck: 'false', role: 'textbox', autocapitalize: 'off',
        'aria-label': 'Область для вставки картинки',
        'data-placeholder': '📋 Скопируйте картинку на сайте и вставьте сюда: Ctrl+V (на планшете: коснитесь и удерживайте → «Вставить»). Можно и перетащить картинку.',
      });
      zone.addEventListener('beforeinput', (e) => e.preventDefault()); // печатать в зоне нельзя, только вставлять
      for (const el of [zone, imgBox]) {
        el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag'); });
        el.addEventListener('dragleave', () => el.classList.remove('drag'));
        el.addEventListener('drop', (e) => {
          e.preventDefault(); el.classList.remove('drag');
          const found = pickImage(e.dataTransfer);
          if (found) addFound(found); else toast('В перетащенном нет картинки', 'error');
        });
      }
      const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true, onChange: () => { if (file.files[0]) addFound({ file: file.files[0] }); } });

      /* --- поиск фото в Википедии / Wikimedia Commons --- */
      const qIn = h('input', { type: 'text', placeholder: 'Что искать: слово или фраза', 'aria-label': 'Запрос для поиска фото' });
      const langSel = h('select', { 'aria-label': 'Язык Википедии' }, h('option', { value: 'ru' }, 'Википедия: русская'), h('option', { value: 'en' }, 'Википедия: English'));
      const grid = h('div', { class: 'stock-grid' });
      let touched = false;
      qIn.addEventListener('input', () => { touched = true; });
      langSel.addEventListener('change', () => { touched = true; });
      const searchBtn = h('button', { class: 'btn', type: 'button' }, 'Найти');
      const search = async () => {
        status.textContent = 'Ищу фото…'; clear(grid);
        try {
          const list = await api.stockSearch(card.id, touched ? { query: qIn.value.trim(), lang: langSel.value } : undefined);
          status.textContent = '';
          if (!list.length) { grid.append(h('p', { class: 'muted small' }, 'Ничего не найдено. Попробуйте другое слово, например по-английски.')); return; }
          for (const cand of list) {
            grid.append(h('button', { class: 'stock-item', type: 'button', title: `${cand.label} · ${cand.source}`, onClick: () => run('Скачиваю фото…', () => api.useStock(card.id, cand)) },
              h('img', { src: cand.thumb, alt: cand.label, loading: 'lazy' }),
              h('span', { class: 'cap' }, cand.label), h('small', { class: 'muted' }, cand.source)));
          }
        } catch (e) { status.textContent = ''; toast(e.message, 'error'); }
      };
      searchBtn.addEventListener('click', search);
      qIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); touched = true; search(); } });
      api.stockQueries(card.id).then((plan) => {
        qIn.value = plan.wiki[0]?.q || ''; langSel.value = plan.wiki[0]?.lang || lang;
        if (!cur.image) search();
      }).catch(() => {});

      drawImg();
      return h('div', { class: 'stack' },
        imgBox, creditLine, sideBox,
        h('div', { class: 'row gap wrap' },
          h('button', { class: 'btn primary', onClick: () => run('Читаю буфер обмена…', async () => api.uploadImage(card.id, await readClipboardImage())) }, '📋 Вставить из буфера'),
          h('button', { class: 'btn', onClick: () => file.click() }, 'Загрузить файл'),
          h('button', { class: 'btn danger-ghost', onClick: () => run('Удаляю…', () => api.delImage(card.id)) }, 'Убрать')),
        zone, file,
        fold('Найти фото в Википедии и Wikimedia Commons',
          [h('p', { class: 'muted small' }, 'Настоящие фотографии из открытых источников, без генерации. Нажмите на картинку, чтобы выбрать. Для конкретных слов (предметы, животные, места) подходит лучше всего; для абстрактных (например, «анализ») результат может быть случайным.'),
            h('div', { class: 'row gap wrap search-row' }, h('div', { style: 'flex:1 1 220px;min-width:0' }, qIn), langSel, searchBtn), grid],
          { key: 'media-stock', open: true, cls: 'panel' }),
        fold('Картинка от ИИ',
          [promptIn, h('p', { class: 'muted small' }, 'Запрос можно поправить, лучше по-английски.'), h('div', { class: 'row' }, genBtn)],
          { key: 'media-ai', open: false, cls: 'panel' }),
        lang === 'en' ? field('Транскрипция (IPA)', h('div', { class: 'row gap' }, ipaIn,
          h('button', { class: 'btn', type: 'button', onClick: () => run('Ищу в словаре…', async () => { const c = await api.fetchIpa(card.id); if (!c.ipa) toast('В словаре такого слова нет — введите вручную', 'info'); return c; }) }, 'Найти'),
          h('button', { class: 'btn', type: 'button', onClick: () => run('Сохраняю…', () => api.editCard(card.id, { term: cur.term, definition: cur.definition, ipa: ipaIn.value })) }, 'Сохранить'))) : null,
        status,
        h('div', { class: 'row end' }, h('button', { class: 'btn', onClick: close }, 'Готово')));
    }, { wide: true, onClose: () => { cleanup(); reload(); } });
  }

  /* ---------- блоки ---------- */
  const blockName = (c) => info.blocks.find((b) => b.id === c.block_id)?.name || null;
  const visible = () => cards.filter((c) => (blockFilter === 'all' ? true : blockFilter === 'none' ? !blockName(c) : c.block_id === Number(blockFilter)));
  const activeBlock = () => info.blocks.find((b) => String(b.id) === blockFilter) || null;
  const filterBlockId = () => (activeBlock() ? activeBlock().id : null);

  function setFilter(f) {
    blockFilter = String(f);
    store.set(`blockFilter:${id}`, blockFilter);
    selected.clear(); selecting = false;
    draw();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function newBlock() {
    const name = await promptDialog('Новый блок', 'Название блока', { placeholder: 'Например, Блок 1 или Глаголы', okLabel: 'Создать' });
    if (!name) return null;
    try { return await api.addBlock(id, name); } catch (e) { toast(e.message, 'error'); return null; }
  }

  async function splitIntoBlocks() {
    const free = info.none.total;
    if (!free) { toast('Все карточки уже распределены по блокам', 'info'); return; }
    const v = await promptDialog('Разделить на блоки', `По сколько карточек в блоке? (без блока сейчас: ${free})`, { value: '10', type: 'number', okLabel: 'Разделить' });
    if (!v) return;
    try {
      const r = await api.splitBlocks(id, Number(v));
      toast(`Создано блоков: ${r.blocks}`, 'success');
      await reload();
    } catch (e) { toast(e.message, 'error'); }
  }

  function blocksBar() {
    if (!info.blocks.length) return null; // блоков нет — строка не нужна; создать блок можно в ⚙️ темы
    const chip = (key, label, n) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(blockFilter === key), onClick: () => setFilter(key) }, label, h('span', { class: 'n' }, n));
    const b = activeBlock();
    // стрелка рядом с «Все» сворачивает всю строку блоков; выбор запоминается (общий для всех тем)
    const open = store.get('blocksBarOpen', true);
    const toggle = h('button', {
      class: 'chip toggle', type: 'button', 'aria-expanded': String(open),
      'aria-label': open ? 'Скрыть блоки' : 'Показать блоки', title: open ? 'Скрыть блоки' : `Показать блоки${info.blocks.length ? ` (${info.blocks.length})` : ''}`,
      onClick: () => { store.set('blocksBarOpen', !open); draw(); },
    }, open ? '‹' : '›');
    const chips = [chip('all', 'Все', cards.length), toggle];
    if (open) {
      if (info.blocks.length) {
        if (info.none.total) chips.push(chip('none', 'Без блока', info.none.total));
        info.blocks.forEach((b) => chips.push(chip(String(b.id), b.name, b.total)));
      }
    } else if (blockFilter === 'none') {
      chips.push(chip('none', 'Без блока', info.none.total)); // чтобы было видно, что показан не весь список
    } else if (b) {
      chips.push(chip(String(b.id), b.name, b.total)); // строка свёрнута, но видно, какой блок открыт
    }
    return h('div', null,
      h('div', { class: 'blocks-bar', role: 'group', 'aria-label': 'Блоки темы' }, chips),
      // открытый блок: компактная кнопка «⚙️ Редактировать блок», раскрывает переименование и удаление (учить — большой кнопкой вверху)
      b ? h('details', { class: 'block-edit' },
        h('summary', null, h('span', { class: 'emoji' }, '⚙️'), h('span', null, 'Редактировать блок')),
        h('div', { class: 'block-edit-body' },
          h('p', { class: 'small muted' }, `«${b.name}» · ${b.total} карт. · выучено ${b.total ? Math.round((b.learned / b.total) * 100) : 0}% · к повторению ${b.due}`),
          h('div', { class: 'row gap wrap' },
            h('button', { class: 'btn small', onClick: async () => {
              const name = await promptDialog('Переименовать блок', 'Название блока', { value: b.name });
              if (!name || name === b.name) return;
              try { await api.editBlock(b.id, name); await reload(); } catch (e) { toast(e.message, 'error'); }
            } }, 'Переименовать'),
            h('button', { class: 'btn small danger-ghost', onClick: async () => {
              if (!(await confirmDialog(`Удалить блок «${b.name}»? Карточки (${b.total}) останутся в теме без блока.`))) return;
              try { await api.delBlock(b.id); await reload(); toast('Блок удалён'); } catch (e) { toast(e.message, 'error'); }
            } }, 'Удалить блок')))) : null);
  }

  /* ---------- выбор нескольких карточек: долгое нажатие включает режим, дальше обычные нажатия ---------- */
  let selecting = false;
  let tableEl = null, lastShown = [];

  function setSelecting(on) {
    selecting = on;
    if (!on) selected.clear();
    tableEl?.classList.toggle('selecting', selecting);
    tableEl?.querySelectorAll('tbody tr').forEach((tr) => tr.classList.toggle('sel', selected.has(Number(tr.dataset.id))));
    updateBulk();
  }

  function toggleCard(cid) {
    if (selected.has(cid)) selected.delete(cid); else selected.add(cid);
    if (!selected.size) { setSelecting(false); return; }
    tableEl?.querySelector(`tbody tr[data-id="${cid}"]`)?.classList.toggle('sel', selected.has(cid));
    updateBulk();
  }

  const onEsc = (e) => { if (e.key === 'Escape' && selecting && !document.querySelector('#modals .backdrop')) setSelecting(false); };
  document.addEventListener('keydown', onEsc);

  /** Панель действий над выбранными карточками (появляется в режиме выбора). */
  function updateBulk() {
    clear(bulkHolder);
    if (!selecting || !selected.size) return;
    const unassigned = blockFilter === 'none';
    const target = unassigned ? null : h('select', { 'aria-label': 'Куда переместить' },
      h('option', { value: '' }, 'Без блока'),
      info.blocks.map((b) => h('option', { value: String(b.id) }, b.name)),
      h('option', { value: '__new' }, '+ Новый блок…'));
    async function moveSelected(to) {
      try {
        if (to === '__new') {
          const block = await newBlock();
          if (!block) return;
          to = block.id;
        }
        const result = await api.moveCards([...selected], to ? Number(to) : null);
        toast(`Перенесено карточек: ${result.moved}`, 'success');
        selecting = false; selected.clear();
        await reload();
      } catch (err) { toast(err.message, 'error'); }
    }
    const chooseBlock = () => modal('Добавить в блок', (close) => h('div', { class: 'stack' },
      info.blocks.map((block) => h('button', { class: 'btn block-choice', onClick: () => {
        close(); moveSelected(block.id);
      } }, block.name)),
      h('button', { class: 'btn', onClick: () => { close(); moveSelected('__new'); } }, '+ Новый блок'),
      h('button', { class: 'btn', onClick: close }, 'Отмена')));
    bulkHolder.append(h('div', { class: 'bulk-bar floating', role: 'toolbar', 'aria-label': 'Действия с выбранными карточками' },
      h('b', null, `Выбрано: ${selected.size}`),
      selected.size < lastShown.length ? h('button', { class: 'btn small', onClick: () => { lastShown.forEach((c) => selected.add(c.id)); setSelecting(true); } }, 'Выбрать все') : null,
      unassigned ? null : h('span', { class: 'muted small' }, 'В блок:'), target,
      h('button', { class: 'btn small primary', onClick: unassigned ? chooseBlock : () => moveSelected(target.value) },
        unassigned ? 'Добавить в блок' : 'Переместить'),
      h('button', { class: 'btn small danger-ghost', onClick: async () => {
        if (!(await confirmDialog(`Удалить выбранные карточки (${selected.size})? Это нельзя отменить.`))) return;
        try {
          const r = await api.delCards([...selected]);
          toast(`Удалено карточек: ${r.deleted}`, 'success');
          selecting = false; selected.clear();
          await reload();
        } catch (e) { toast(e.message, 'error'); }
      } }, 'Удалить'),
      h('button', { class: 'btn small', onClick: () => setSelecting(false) }, 'Готово')));
  }

  function rowFor(c) {
    const tr = h('tr', { class: selected.has(c.id) ? 'sel' : '', 'data-id': String(c.id) });
    let editing = false, timer = null, sx = 0, sy = 0, longFired = false;
    const cancel = () => { clearTimeout(timer); timer = null; };
    const startSelection = () => {
      if (selecting || editing) return;
      longFired = true;
      navigator.vibrate?.(15);
      selected.clear(); selected.add(c.id);
      setSelecting(true);
    };
    // долгое нажатие (палец или мышь) включает режим выбора
    tr.addEventListener('pointerdown', (e) => {
      if (selecting || editing || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (e.target.closest('button, input, textarea, select, a')) return;
      sx = e.clientX; sy = e.clientY; longFired = false;
      cancel();
      timer = setTimeout(() => { timer = null; startSelection(); }, 450);
    });
    tr.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel(); }); // это прокрутка, а не нажатие
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) tr.addEventListener(t, cancel);
    tr.addEventListener('contextmenu', (e) => { if (editing) return; e.preventDefault(); cancel(); startSelection(); }); // правая кнопка мыши / системное долгое нажатие
    // в режиме выбора обычное нажатие добавляет или убирает карточку (кнопки строки при этом не срабатывают)
    tr.addEventListener('click', (e) => {
      if (longFired) { longFired = false; e.preventDefault(); e.stopPropagation(); return; }
      if (!selecting || editing) return;
      e.preventDefault(); e.stopPropagation();
      toggleCard(c.id);
    }, true);

    const tag = blockFilter === 'all' && blockName(c) ? h('div', null, h('span', { class: 'blk-tag' }, blockName(c))) : null;
    const view = () => {
      editing = false;
      clear(tr).append(
        h('td', { class: 'c-term' }, h('span', { class: 'selmark', 'aria-hidden': 'true' }), h('b', null, c.term), c.ipa ? h('div', { class: 'ipa' }, c.ipa) : null, tag),
        h('td', { class: 'c-def' }, c.definition),
        h('td', { class: 'c-img' }, c.image ? h('img', { class: 'thumb', src: c.image, alt: '', loading: 'lazy', draggable: 'false' }) : null),
        h('td', null, h('span', { class: `box ${BOX_COLORS[c.box - 1]}`, title: c.learned ? 'Выучена' : `Коробка ${c.box}` }, c.learned ? '✓' : c.box)),
        h('td', { class: 'c-act' },
          speechSupported ? h('button', { class: 'icon-btn', 'aria-label': 'Озвучить', title: 'Озвучить', onClick: () => speak(c.term, lang) }, '🔊') : null,
          h('button', { class: 'icon-btn', 'aria-label': 'Картинка и транскрипция', title: 'Картинка и транскрипция', onClick: () => mediaDialog(c) }, '🖼'),
          h('button', { class: 'icon-btn', 'aria-label': 'Изменить', title: 'Изменить', onClick: edit }, '✎'),
          h('button', { class: 'icon-btn', 'aria-label': 'Удалить', title: 'Удалить', onClick: async () => {
            if (!(await confirmDialog(`Удалить карточку «${c.term}»?`))) return;
            try { await api.delCard(c.id); await reload(); } catch (e) { toast(e.message, 'error'); }
          } }, '🗑')));
    };
    const edit = () => {
      editing = true;
      const t = h('input', { type: 'text', value: c.term, 'aria-label': 'Термин' });
      const d = h('textarea', { rows: 2, 'aria-label': 'Определение' }, c.definition);
      const save = async () => {
        try { Object.assign(c, await api.editCard(c.id, { term: t.value, definition: d.value })); view(); drawStats(); }
        catch (e) { toast(e.message, 'error'); }
      };
      const onKey = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } if (e.key === 'Escape') view(); };
      t.addEventListener('keydown', onKey); d.addEventListener('keydown', onKey);
      clear(tr).append(h('td', null, t), h('td', { colspan: 2 }, d), h('td'),
        h('td', { class: 'c-act' }, h('button', { class: 'btn primary small', onClick: save }, 'OK'), h('button', { class: 'btn small', onClick: view }, '✕')));
      t.focus();
    };
    view();
    return tr;
  }

  /* ---------- окно «Новая карточка»: можно добавлять подряд, не закрывая ---------- */
  function addCardDialog() {
    let count = 0;
    modal('Новая карточка', (close) => {
      const term = h('input', { type: 'text', placeholder: 'Термин', 'aria-label': 'Термин', required: true });
      const def = h('textarea', { rows: 3, placeholder: 'Определение', 'aria-label': 'Определение', required: true });
      const blockSel = info.blocks.length ? h('select', { 'aria-label': 'Блок' },
        h('option', { value: '' }, 'Без блока'),
        info.blocks.map((b) => h('option', { value: String(b.id), selected: b.id === filterBlockId() }, b.name))) : null;
      const done = h('p', { class: 'muted small', 'aria-live': 'polite' });
      const submit = async (e) => {
        e?.preventDefault();
        if (!term.value.trim() || !def.value.trim()) { toast('Заполните термин и определение', 'error'); return; }
        try {
          await api.addCard(id, { term: term.value, definition: def.value, block_id: blockSel?.value ? Number(blockSel.value) : null });
          count++;
          done.textContent = `Добавлено: ${count}. Можно вводить следующую.`;
          term.value = ''; def.value = ''; term.focus();
        } catch (err) { toast(err.message, 'error'); }
      };
      def.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) submit(e); });
      return h('form', { class: 'stack', onSubmit: submit },
        field('Термин', term), field('Определение', def, 'Enter — добавить, Shift+Enter — новая строка'),
        blockSel ? field('Блок', blockSel) : null,
        done,
        h('div', { class: 'row end gap' }, h('button', { type: 'button', class: 'btn', onClick: close }, 'Готово'), h('button', { type: 'submit', class: 'btn primary' }, 'Добавить')));
    }, { onClose: () => { if (count) reload(); } });
  }

  /* ---------- ⚙️ темы: редкие действия ---------- */
  function topicSettings() {
    modal('Настройки темы', (close) => h('div', { class: 'stack' },
      h('p', { class: 'muted small' }, `${topic.name} · ${cardsWord(cards.length)}`),
      h('div', { class: 'stack tight' },
        h('button', { class: 'btn', onClick: () => { close(); openBulkImport(topic, reload, { blockId: filterBlockId() }); } }, 'Импорт текстом'),
        h('button', { class: 'btn', onClick: async () => { close(); const b = await newBlock(); if (b) { await reload(); setFilter(b.id); } } }, '+ Новый блок'),
        cards.length >= 2 ? h('button', { class: 'btn', title: 'Разложить карточки без блока по группам одинакового размера', onClick: () => { close(); splitIntoBlocks(); } }, 'Разделить на блоки…') : null,
        h('button', { class: 'btn', onClick: () => { close(); openTopicForm(topic.module_id, topic); } }, 'Переименовать'),
        h('button', { class: 'btn', disabled: !cards.length, onClick: () => api.downloadTopic(id) }, 'Экспорт текст'),
        h('button', { class: 'btn danger-ghost', onClick: async () => {
          if (!(await confirmDialog(`Удалить тему «${topic.name}», ${cardsWord(cards.length)}${info.blocks.length ? ` и блоки (${info.blocks.length})` : ''}? Это нельзя отменить.`))) return;
          try { await api.delTopic(id); close(); await refreshTree(); toast('Тема удалена'); go(`#/m/${topic.module_id}`); } catch (e) { toast(e.message, 'error'); }
        } }, 'Удалить тему'))));
  }

  function draw() {
    const missingIpa = lang === 'en' ? cards.filter((c) => !c.ipa && !c.ipa_tried).length : 0;
    const missingImg = cards.filter((c) => !c.image).length;
    const due = cards.filter((c) => c.next_review <= state.tree.today).length;
    const shown = visible();
    lastShown = shown;
    if (selecting && !selected.size) selecting = false;
    clear(head).append(h('header', { class: 'page-head' },
      h('div', null,
        h('p', { class: 'crumbs small' }, h('a', { href: `#/m/${topic.module.id}` }, topic.module.name), ' ›'),
        h('h1', null, topic.name), h('p', { class: 'muted' }, cardsWord(cards.length) + (info.blocks.length ? ` · блоков: ${info.blocks.length}` : '') + (due ? ` · ${due} к повторению` : ''))),
      h('div', { class: 'row gap head-actions' },
        h('button', { class: 'btn primary study-btn', disabled: !cards.length, onClick: () => openStudyLauncher({ scope: 'topic', id, title: topic.name, block: blockFilter }) }, 'Учить'),
        h('button', { class: 'btn emoji-btn tall', 'aria-label': 'Настройки темы', title: 'Импорт текстом, переименование, экспорт, удаление', onClick: topicSettings }, h('span', { class: 'emoji' }, '⚙️')))));

    const enrich = (opts, label) => async () => {
      try {
        const { queued } = await api.enrich({ scope: 'topic', id, ...opts });
        if (!queued) { toast('Нечего дополнять', 'info'); return; }
        toast(`${label}: в очереди ${queued}`, 'info'); watchQueue(true);
      } catch (e) { toast(e.message, 'error'); }
    };

    const emptyHint = !cards.length
      ? h('div', { class: 'empty' }, h('h2', null, 'В теме пока нет карточек'), h('p', { class: 'muted' }, 'Добавьте карточку или вставьте сразу весь список текстом.'),
          h('div', { class: 'row gap center-row wrap' },
            h('button', { class: 'btn primary', onClick: addCardDialog }, '+ Добавить карточку'),
            h('button', { class: 'btn', onClick: () => openBulkImport(topic, reload, { blockId: filterBlockId() }) }, 'Импорт текстом')))
      : h('div', { class: 'empty' }, h('h2', null, blockFilter === 'none' ? 'Нет карточек без блока' : 'В этом блоке пока нет карточек'),
          h('p', { class: 'muted' }, 'На вкладке «Все» зажмите карточку, отметьте нужные и перенесите их сюда, либо добавьте новую.'),
          h('div', { class: 'row gap center-row wrap' },
            h('button', { class: 'btn primary', onClick: addCardDialog }, '+ Добавить'),
            h('button', { class: 'btn', onClick: () => setFilter('all') }, 'Показать все карточки')));

    tableEl = shown.length ? h('table', { class: 'cards-table' + (selecting ? ' selecting' : '') },
      h('thead', null, h('tr', null, h('th', null, 'Термин'), h('th', null, 'Определение'), h('th', null), h('th', { title: 'Коробка Лейтнера' }, 'Кор.'), h('th', null))),
      h('tbody', null, shown.map((c) => rowFor(c)))) : null;

    clear(body).append(
      blocksBar(),
      bulkHolder,
      cards.length ? h('div', { class: 'row gap wrap toolbar' },
        h('button', { class: 'btn primary', onClick: addCardDialog }, '+ Добавить'),
        lang === 'en' ? h('button', { class: 'btn small', disabled: !missingIpa, onClick: enrich({ ipa: true }, 'Транскрипции') }, `Подтянуть транскрипции${missingIpa ? ` (${missingIpa})` : ''}`) : null,
        h('button', { class: 'btn small', disabled: !missingImg, onClick: enrich({ stock: true }, 'Фото') }, `Найти фото (Wikimedia)${missingImg ? ` (${missingImg})` : ''}`)) : null,
      tableEl ? h('div', { class: 'table-wrap' }, tableEl) : emptyHint);
    updateBulk();
    drawStats();
  }

  draw();
  return () => { window.removeEventListener('cards-changed', onChanged); document.removeEventListener('keydown', onEsc); };
}
