import { Feed, checkBridge } from './feed.mjs';
import { cropRegion, endpoint } from './wire.mjs';

const $ = id => document.getElementById(id);
const storage = {
  read(key, fallback) {
    try { return JSON.parse(localStorage.getItem('tgcast-' + key)) ?? fallback; }
    catch { return fallback; }
  },
  write(key, value) {
    try { localStorage.setItem('tgcast-' + key, JSON.stringify(value)); return true; }
    catch { return false; }
  }
};
const stored = storage.read('addresses', ['192.168.4.1']);
const saved = new Set((Array.isArray(stored) ? stored : ['192.168.4.1'])
  .filter(x => typeof x === 'string').map(endpoint).filter(Boolean));
const feeds = new Map(), tiles = [];
let bridgeToken = '', checking = null;
let crop = storage.read('crop', false) === true;
$('crop').checked = crop;
$('origin-note').textContent = 'If the bridge asks for an allowed origin, use ' + location.origin + '.';

function button(title, action, className = '') {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = title; b.className = className;
  b.addEventListener('click', action);
  return b;
}

function updateTile(tile) {
  const { feed, els } = tile;
  const { status, metrics } = feed;
  els.status.textContent = els.status.title = status;
  els.reconnect.hidden = !!feed.run;
  els.reconnect.disabled = !bridgeToken;
  els.placeholder.hidden = !!feed.picture && !!feed.run;
  els.placeholder.textContent = status;
  els.canvas.hidden = !feed.picture || !feed.run;
  els.fps.textContent = metrics ? metrics.fps.toFixed(1) : '–';
  els.drop.textContent = metrics ? metrics.dropped + (metrics.gogglesStats ? '' : '*') : '–';
  els.rate.textContent = metrics ? metrics.bitrate.toFixed(2) : '–';
  els.peak.textContent = metrics ? metrics.peak.toFixed(2) : '–';
}
function updateFeed(feed) {
  if (!feed.run) feed.picture = null;
  for (const tile of tiles) if (tile.feed === feed) updateTile(tile);
}

function paint(tile, source) {
  const { canvas, ctx } = tile.els;
  const region = cropRegion(source.width, source.height, crop);
  const w = Math.round(region.width), h = Math.round(region.height);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  ctx.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, w, h);
}

function frameReady(feed, frame) {
  // Retain one canvas image per source; mirrors share it and the same decoder.
  let isFirst = false;
  if (!feed.picture) {
    feed.picture = document.createElement('canvas');
    isFirst = true;
  }
  const image = feed.picture, w = frame.displayWidth, h = frame.displayHeight;
  if (image.width !== w || image.height !== h) {
    image.width = w; image.height = h;
  }
  image.getContext('2d').drawImage(frame, 0, 0, w, h);
  for (const tile of tiles) if (tile.feed === feed) paint(tile, image);
  if (isFirst) updateFeed(feed);
}

function metric(label, unit, help, parent) {
  const group = document.createElement('span');
  const labelNode = document.createElement('span');
  const value = document.createElement('span');
  labelNode.className = 'metric-label';
  labelNode.textContent = label;
  group.title = help;
  group.append(labelNode, value);
  if (unit) {
    const unitNode = document.createElement('span');
    unitNode.className = 'rate-unit';
    unitNode.textContent = unit;
    group.append(unitNode);
  }
  parent.append(group);
  return value;
}

function removeTile(tile) {
  tiles.splice(tiles.indexOf(tile), 1);
  tile.element.remove();
  // Free the removed canvas backing store.
  tile.els.canvas.width = tile.els.canvas.height = 1;
  if (!tiles.some(other => other.feed === tile.feed)) {
    feeds.delete(tile.feed.address);
    tile.feed.stop();
  }
  updateGrid();
}

function addSource(address) {
  if (tiles.length >= 4) return;
  let feed = feeds.get(address), start = false;
  if (!feed) {
    feed = new Feed(address, updateFeed, frameReady);
    feeds.set(address, feed);
    start = true;
  }
  const element = document.createElement('article');
  element.className = 'tile';
  const head = document.createElement('div');
  head.className = 'tile-head';
  const label = document.createElement('small');
  const ip = document.createElement('span');
  ip.className = 'address'; ip.textContent = ip.title = address;
  const reconnect = button('Reconnect', () => feed.connect(bridgeToken), 'reconnect');
  const remove = button('×', () => removeTile(tile), 'remove');
  remove.title = 'Remove tile';
  head.append(label, ip, reconnect, remove);
  const view = document.createElement('div');
  view.className = 'viewport';
  const placeholder = document.createElement('span');
  placeholder.className = 'viewport-placeholder';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  const ctx = canvas.getContext('2d', { alpha: false });
  view.append(placeholder, canvas);
  const bar = document.createElement('div');
  bar.className = 'metrics';
  const status = document.createElement('span');
  status.className = 'status';
  bar.append(status);
  const fps = metric('FPS', '', 'Decoded frames rendered each second', bar);
  const drop = metric('Drop', '', 'Goggles-reported drops plus skipped browser frames. * No goggles stats yet.', bar);
  const rate = metric('Rate', ' Mb/s', 'Received H.264 payload per second (Mb/s)', bar);
  const peak = metric('Peak', ' Mb/s', 'Highest measured one-second payload bitrate this connection (Mb/s)', bar);
  element.append(head, view, bar);
  const tile = { feed, element, els: { label, remove, reconnect, placeholder, canvas, ctx, status, fps, drop, rate, peak } };
  tiles.push(tile);
  $('grid').append(element);
  if (feed.picture) paint(tile, feed.picture);
  updateTile(tile);
  updateGrid();
  if (start && bridgeToken) feed.connect(bridgeToken);
}

function updateGrid() {
  $('source-count').textContent = tiles.length + ' / 4 sources';
  $('add-source').disabled = tiles.length >= 4;
  $('grid').dataset.count = tiles.length;
  $('grid').hidden = !tiles.length;
  $('empty').hidden = !!tiles.length;
  tiles.forEach(({ els }, index) => {
    els.label.textContent = 'Source ' + (index + 1);
    els.canvas.setAttribute('aria-label', 'Live video for source ' + (index + 1));
    els.remove.setAttribute('aria-label', 'Remove source ' + (index + 1));
    els.reconnect.setAttribute('aria-label', 'Reconnect source ' + (index + 1));
  });
}

function toggleMenu(show) {
  $('add-menu').hidden = !show;
  $('add-source').setAttribute('aria-expanded', String(show));
  if (show) renderMenu();
}
function renderMenu() {
  const entries = Array.from(saved, address => button(address, () => {
    toggleMenu(false);
    addSource(address);
    if (!$('add-source').disabled) $('add-source').focus();
    else tiles.at(-1)?.els.remove.focus();
  }));
  entries.push(button('Add Address…', manage));
  $('add-menu').replaceChildren(...entries);
}

function saveAddresses(message) {
  const missedStorage = !storage.write('addresses', [...saved]);
  $('address-notice').textContent = message + (missedStorage ? ' Browser storage is unavailable; addresses are saved only in this tab.' : '');
  renderAddresses();
}

function renderAddresses() {
  $('saved-addresses').replaceChildren(...Array.from(saved, address => {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = address;
    row.append(label, button('Forget', () => {
      saved.delete(address);
      saveAddresses('Forgot ' + address + '.');
      $('address').focus();
    }));
    row.lastChild.setAttribute('aria-label', 'Forget ' + address);
    return row;
  }));
}

function manage() {
  toggleMenu(false);
  renderAddresses();
  $('address-notice').textContent = '';
  $('addresses').showModal();
  $('address').focus();
}

function bridgeState(message, ready = false) {
  $('bridge-status').textContent = message;
  $('bridge-status').dataset.ready = String(ready);
  $('bridge-open').textContent = ready ? 'Bridge Settings…' : 'Connect Bridge…';
}

$('add-source').addEventListener('click', () => toggleMenu($('add-menu').hidden));
document.addEventListener('click', event => { if (!event.target.closest('.source-menu')) toggleMenu(false); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('add-menu').hidden) {
    toggleMenu(false);
    $('add-source').focus();
  }
});
$('manage').addEventListener('click', manage);
$('addresses-close').addEventListener('click', () => $('addresses').close());
$('address-form').addEventListener('submit', event => {
  event.preventDefault();
  const address = endpoint($('address').value);
  if (!address) {
    $('address-notice').textContent = 'Enter a private IPv4 address (10.x.x.x, 172.16–31.x.x or 192.168.x.x) and optional port.';
    return;
  }
  if (saved.has(address)) {
    $('address-notice').textContent = address + ' is already saved. Add it again from Add Source to mirror it.';
    return;
  }
  if (saved.size >= 64) { $('address-notice').textContent = 'Forget an address before saving a new one (64 maximum).'; return; }
  saved.add(address);
  $('address').value = '';
  saveAddresses('Saved ' + address + '.');
  $('address').focus();
});
$('crop').addEventListener('change', () => {
  crop = $('crop').checked;
  storage.write('crop', crop);
  for (const tile of tiles) if (tile.feed.picture) paint(tile, tile.feed.picture);
});

$('bridge-open').addEventListener('click', () => {
  $('bridge-disconnect').hidden = !bridgeToken;
  if (!checking) $('bridge-notice').textContent = '';
  $('bridge').showModal();
  $('token').focus();
});
$('bridge-close').addEventListener('click', () => $('bridge').close());
$('bridge').addEventListener('close', () => { $('token').value = ''; });
$('bridge-disconnect').addEventListener('click', () => {
  bridgeToken = '';
  for (const feed of feeds.values()) feed.stop('Connect the local bridge to start this source.');
  bridgeState('Bridge not connected');
  $('bridge').close();
});
$('bridge-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (checking) return;
  const proposed = $('token').value.trim();
  $('token').value = '';
  if (!proposed || !/^[!-~]{1,256}$/.test(proposed)) {
    $('bridge-notice').textContent = 'Paste the token printed by the bridge.';
    return;
  }
  const attempt = new AbortController();
  checking = attempt;
  $('bridge-connect').disabled = $('bridge-disconnect').disabled = true;
  $('bridge-notice').textContent = 'Checking the bridge…';
  if (!bridgeToken) bridgeState('Checking the local bridge…');
  try {
    await checkBridge(proposed, attempt.signal);
    if (attempt.signal.aborted) return;
    bridgeToken = proposed;
    bridgeState('Local bridge connected', true);
    for (const feed of feeds.values()) feed.connect(bridgeToken);
    $('bridge').close();
  } catch (error) {
    if (attempt.signal.aborted) return;
    $('bridge-notice').textContent = error.name === 'TimeoutError'
      ? 'The local bridge check timed out. Check the bridge and local network permission.'
      : error.message;
    if (!bridgeToken) bridgeState($('bridge-notice').textContent);
  } finally {
    checking = null;
    $('bridge-connect').disabled = $('bridge-disconnect').disabled = false;
  }
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then(() => { $('offline-status').textContent = 'App cached for offline use. Live video still needs the local bridge and goggles.'; })
    .catch(() => { $('offline-status').textContent = 'Offline app cache could not be installed.'; });
} else {
  $('offline-status').textContent = 'Open over HTTPS or localhost to enable offline installation.';
}
window.addEventListener('pagehide', () => {
  checking?.abort();
  $('token').value = '';
  if ($('bridge').open) $('bridge').close();
  bridgeToken = '';
  bridgeState('Bridge not connected');
  for (const feed of feeds.values()) feed.stop('Connect the local bridge to start this source.');
});
