// Удержание названия включает перетаскивание; короткое касание открывает тему.
export function enableTopicOrder(list, saveOrder, showError) {
  let gesture;
  let frame;
  let skipClick = false;
  let saving = false;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const tiles = () => [...list.children];
  const order = () => tiles().map((tile) => Number(tile.dataset.topicId));

  function move(tile, target) {
    const items = tiles();
    const others = items.filter((item) => item !== tile);
    const before = others.map((item) => item.getBoundingClientRect());
    if (items.indexOf(tile) < items.indexOf(target)) target.after(tile);
    else target.before(tile);

    if (reducedMotion.matches) return;
    others.forEach((item, index) => {
      const after = item.getBoundingClientRect();
      const x = before[index].left - after.left;
      const y = before[index].top - after.top;
      if (x || y) item.animate([{ translate: `${x}px ${y}px` }, { translate: '0 0' }], {
        duration: 180, easing: 'ease-out',
      });
    });
  }

  async function save(previous) {
    list.classList.add('reordering');
    saving = true;
    try { await saveOrder(order()); }
    catch (error) {
      list.append(...previous);
      throw error;
    } finally {
      saving = false;
      list.classList.remove('reordering');
    }
  }

  function tick() {
    const { tile, x, y, offsetX, offsetY } = gesture;
    const edge = 64;
    if (y < edge) window.scrollBy(0, -Math.min(18, edge - y));
    if (y > innerHeight - edge) window.scrollBy(0, Math.min(18, y - innerHeight + edge));
    const target = document.elementFromPoint(x, y)?.closest('[data-topic-id]');
    if (target?.parentElement === list && target !== tile) {
      const rect = target.getBoundingClientRect();
      const sameRow = Math.abs(tile.offsetTop - target.offsetTop) < 4;
      const forward = tiles().indexOf(tile) < tiles().indexOf(target);
      const pastCenter = sameRow ? x > rect.left + rect.width / 2 : y > rect.top + rect.height / 2;
      if (forward === pastCenter) move(tile, target);
    }
    tile.style.translate = '';
    const rect = tile.getBoundingClientRect();
    tile.style.translate = `${x - offsetX - rect.left}px ${y - offsetY - rect.top}px`;
    frame = requestAnimationFrame(tick);
  }

  function end(commit) {
    if (!gesture) return;
    const { timer, tile, previous, pointerId } = gesture;
    gesture = null;
    clearTimeout(timer);
    if (!previous) return;
    cancelAnimationFrame(frame);
    tile.classList.remove('dragging');
    tile.style.translate = '';
    if (list.hasPointerCapture(pointerId)) list.releasePointerCapture(pointerId);
    if (commit && tiles().some((item, index) => item !== previous[index])) {
      return save(previous);
    }
    if (!commit) list.append(...previous);
    list.classList.remove('reordering');
  }

  list.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    skipClick = false;
    if (!event.target.closest('.topic-sort-handle') || saving) return;
    const tile = event.target.closest('[data-topic-id]');
    const { clientX: x, clientY: y, pointerId } = event;
    const timer = setTimeout(() => {
      const rect = tile.getBoundingClientRect();
      Object.assign(gesture, { previous: tiles(), offsetX: x - rect.left, offsetY: y - rect.top });
      skipClick = true;
      list.setPointerCapture(pointerId);
      list.classList.add('reordering');
      tile.classList.add('dragging');
      tick();
    }, 250);
    gesture = { tile, x, y, pointerId, timer };
  });

  list.addEventListener('pointermove', (event) => {
    if (gesture?.pointerId !== event.pointerId) return;
    if (gesture.previous) Object.assign(gesture, { x: event.clientX, y: event.clientY });
    else if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 10) end(false);
  });
  list.addEventListener('pointerleave', () => { if (!gesture?.previous) end(false); });
  list.addEventListener('pointerup', (event) => {
    if (gesture?.pointerId === event.pointerId) end(true)?.catch(showError);
  });
  list.addEventListener('pointercancel', (event) => {
    if (gesture?.pointerId === event.pointerId) end(false);
  });
  list.addEventListener('lostpointercapture', (event) => {
    if (event.target === list && gesture?.pointerId === event.pointerId) end(false);
  });
  list.addEventListener('contextmenu', (event) => {
    if (event.target.closest('.topic-sort-handle')) event.preventDefault();
  });
  list.addEventListener('click', (event) => {
    if (!skipClick || !event.detail) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  list.addEventListener('keydown', (event) => {
    const handle = event.target.closest('.topic-sort-handle');
    if (!handle) return;
    if (event.key === 'Escape' && gesture) { end(false); return; }
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!step || saving || gesture) return;
    event.preventDefault();
    const tile = handle.closest('[data-topic-id]');
    const previous = tiles();
    const target = previous[previous.indexOf(tile) + step];
    if (!target) return;
    move(tile, target);
    handle.focus();
    save(previous).catch(showError);
  });
}
