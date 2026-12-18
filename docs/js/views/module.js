import { h, cardsWord, toast } from '../ui.js';
import { api } from '../api.js';
import { findModule, openModuleForm, openTopicForm, refreshTree, toggleModuleArchive } from '../app.js';
import { openStudyLauncher } from './launcher.js';
import { statsSection } from './stats.js';
import { enableTopicOrder } from '../lib/topic-order.js';

const LANG = { en: 'Английский', ru: 'Русский' };

export async function renderModule({ main, id }) {
  const m = findModule(id);
  if (!m) { main.append(h('div', { class: 'empty' }, h('h2', null, 'Модуль не найден'), h('a', { href: '#/', class: 'btn' }, 'На главную'))); return; }

  main.append(
    h('header', { class: 'page-head' },
      h('div', null, h('h1', null, h('button', {
        class: 'module-title', title: m.archived ? 'Убрать из архива' : 'Добавить в архив',
        onClick: () => toggleModuleArchive(m),
      }, m.name)), m.archived ? h('span', { class: 'badge' }, 'В архиве') : null,
        h('p', { class: 'muted' }, `${LANG[m.term_lang]} → ${LANG[m.def_lang]} · ${m.topics.length} тем · ${cardsWord(m.total)}`),
        m.description ? h('p', null, m.description) : null),
      h('div', { class: 'row gap wrap' },
        h('button', { class: 'btn primary study-btn', disabled: !m.total, onClick: () => openStudyLauncher({ scope: 'module', id: m.id, title: m.name }) },
          m.due ? `Учить модуль · ${m.due} к повторению` : 'Учить модуль'),
        h('button', { class: 'btn emoji-btn tall', 'aria-label': 'Настройки модуля', title: 'Настройки модуля: темы, экспорт, удаление', onClick: () => openModuleForm(m) }, h('span', { class: 'emoji' }, '⚙️')))));

  if (!m.topics.length) {
    main.append(h('div', { class: 'empty' }, h('h2', null, 'В модуле пока нет тем'),
      h('button', { class: 'btn primary', onClick: () => openTopicForm(m.id) }, '+ Создать тему')));
  } else {
    const list = h('div', { class: 'grid cards-grid topic-list' });
    for (const t of m.topics) {
      list.append(h('article', { class: 'tile', 'data-topic-id': t.id },
        h('h3', null, h('a', {
          href: `#/t/${t.id}`, class: m.topics.length > 1 ? 'topic-sort-handle' : null,
          draggable: 'false', title: m.topics.length > 1 ? 'Удерживайте для перетаскивания или используйте стрелки ↑ и ↓' : null,
          'aria-keyshortcuts': m.topics.length > 1 ? 'ArrowUp ArrowDown' : null,
        }, t.name)),
        h('p', { class: 'small muted' }, `${cardsWord(t.total)} · выучено ${t.learned}`),
        h('div', { class: 'row gap' },
          h('button', { class: 'btn primary grow', disabled: !t.total, onClick: () => openStudyLauncher({ scope: 'topic', id: t.id, title: t.name }) }, t.due ? `Учить · ${t.due}` : 'Учить'),
          h('a', { class: 'btn', href: `#/t/${t.id}` }, 'Открыть'))));
    }
    if (m.topics.length > 1) enableTopicOrder(list, async (ids) => {
      await api.reorderTopics(m.id, ids);
      await refreshTree();
    }, (err) => toast(err.message, 'error'));
    main.append(list);
  }

  if (m.total) main.append(statsSection('Статистика модуля', 'module', await api.stats('module', m.id)));
}
