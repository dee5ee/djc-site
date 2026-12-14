// Filter box on long resource lists
document.querySelectorAll('input[data-filter]').forEach(input => {
  const rows = [...document.querySelectorAll('.entries li')];
  input.addEventListener('input', () => {
    const q = input.value.toLowerCase().trim();
    rows.forEach(li => { li.hidden = !!q && !li.textContent.toLowerCase().includes(q); });
  });
});

// Project pages: a portrait followed by two landscapes sits as portrait left, landscapes stacked right
(async () => {
  const main = document.querySelector('main[data-layout]');
  if (!main) return;
  const items = [...main.children];
  await Promise.all(items.map(n => {
    const i = n.querySelector('img');
    return i && !i.complete ? new Promise(r => { i.onload = i.onerror = r; }) : 0;
  }));
  const shape = n => {
    const i = n.querySelector('img');
    return !i ? null : i.naturalHeight > i.naturalWidth ? 'tall' : 'wide';
  };
  for (let k = 0; k < items.length; k++) {
    const [a, b, c] = items.slice(k, k + 3);
    if (shape(a) !== 'tall') continue;
    if (b && c && shape(b) === 'wide' && shape(c) === 'wide') {
      const group = document.createElement('div'), stack = document.createElement('div');
      group.className = 'group'; stack.className = 'stack';
      a.before(group); stack.append(b, c); group.append(a, stack);
      k += 2;
    } else a.className = 'tall';
  }
})();
