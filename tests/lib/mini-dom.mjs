/**
 * Мини-DOM для смоуков точки сборки (tests/integration/smoke.mjs — main.ts на
 * настоящих модулях; tests/render/wiring-smoke.mjs, раздел NET — сетевой Рейд):
 * ровно то, что трогают src/ui, src/input, src/net/relay-url и сборка. Вынесен
 * из integration-смоука (SUMWOLF-155) общим модулем в волне 5 SUMWOLF-160 —
 * второму смоуку нужен тот же DOM, своя копия расходилась бы молча.
 *
 * Контракты, которые повторяет мини-DOM (проверены смоуками, не упрощаются):
 *  - Node.contains: null → false, не-Node → TypeError (SUMWOLF-92);
 *  - dispatchEvent: capture от корня к цели, цель, bubble вверх, stopPropagation;
 *  - hidden/disabled/tabIndex/className/classList/focus/blur/offsetWidth/clientWidth;
 *  - canvas: getContext('2d') с createImageData/putImageData (счётчик puts,
 *    последний кадр lastImage);
 *  - performance.now(), requestAnimationFrame — время и кадры шагает смоук
 *    (step): тот же clock видит net-слой (wallClock), поэтому расписание тиков
 *    концентратора детерминировано кадрами смоука;
 *  - window.location.href — адрес страницы (relay-url считает дефолт релея).
 *
 * Установка: `const dom = installDom({ href })` — объявляет globalThis window,
 * document, performance, requestAnimationFrame, cancelAnimationFrame,
 * ResizeObserver; возвращает { window, document, canvas, created, clock, step }.
 * Повторный вызов (второй «браузер» в одном процессе) переопределяет глобалы:
 * прежний бандл держит свои элементы, но его кадр больше не шагает — его rAF
 * остался в старой очереди.
 */

export class FakeEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = false;
    this.cancelable = false;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this._stopped = false;
    this._immediate = false;
    Object.assign(this, init);
  }
  stopPropagation() {
    this._stopped = true;
  }
  stopImmediatePropagation() {
    this._stopped = true;
    this._immediate = true;
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
}

export class FakeNode {
  constructor() {
    this._parent = null;
    this._listeners = [];
  }
  get parentNode() {
    return this._parent;
  }
  get parentElement() {
    return this._parent instanceof FakeElement ? this._parent : null;
  }
  addEventListener(type, listener, options) {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    this._listeners.push({ type, listener, capture });
  }
  removeEventListener(type, listener) {
    this._listeners = this._listeners.filter((l) => !(l.type === type && l.listener === listener));
  }
  _invoke(event, captureOnly) {
    for (const l of [...this._listeners]) {
      if (event._immediate) break;
      if (l.type !== event.type) continue;
      if (captureOnly !== null && l.capture !== captureOnly) continue;
      if (typeof l.listener === 'function') l.listener.call(this, event);
      else l.listener.handleEvent(event);
    }
  }
  dispatchEvent(event) {
    const path = [];
    for (let n = this; n !== null; n = n._parent) path.push(n);
    event.target = this;
    event._stopped = false;
    event._immediate = false;
    for (let i = path.length - 1; i > 0 && !event._stopped; i--) {
      event.currentTarget = path[i];
      path[i]._invoke(event, true);
    }
    event.currentTarget = path[0];
    path[0]._invoke(event, null);
    if (event.bubbles) {
      for (let i = 1; i < path.length && !event._stopped; i++) {
        event.currentTarget = path[i];
        path[i]._invoke(event, false);
      }
    }
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
}

export class ClassList {
  constructor(owner) {
    this.owner = owner;
  }
  _set() {
    return new Set(this.owner.className.split(/\s+/).filter(Boolean));
  }
  _write(set) {
    this.owner.className = [...set].join(' ');
  }
  add(...names) {
    const s = this._set();
    for (const n of names) s.add(n);
    this._write(s);
  }
  remove(...names) {
    const s = this._set();
    for (const n of names) s.delete(n);
    this._write(s);
  }
  toggle(name, force) {
    const s = this._set();
    const on = force === undefined ? !s.has(name) : Boolean(force);
    if (on) s.add(name);
    else s.delete(name);
    this._write(s);
    return on;
  }
  contains(name) {
    return this._set().has(name);
  }
}

export const textNode = (data) => ({ nodeType: 3, data, _parent: null });

export class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.style = {};
    this._children = [];
    this._attrs = new Map();
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.tabIndex = -1;
    this.classList = new ClassList(this);
  }
  get id() {
    return this._attrs.get('id') ?? '';
  }
  set id(value) {
    this._attrs.set('id', String(value));
  }
  get children() {
    return this._children.filter((c) => c instanceof FakeElement);
  }
  _adopt(node, index) {
    node.remove?.();
    this._children.splice(index, 0, node);
    node._parent = this;
    return node;
  }
  appendChild(node) {
    return this._adopt(node, this._children.length);
  }
  append(...nodes) {
    for (const n of nodes) {
      this._adopt(typeof n === 'string' ? textNode(n) : n, this._children.length);
    }
  }
  insertBefore(node, ref) {
    const index = this._children.indexOf(ref);
    if (index < 0) throw new Error('insertBefore: ссылка — не ребёнок');
    return this._adopt(node, index);
  }
  replaceChildren(...nodes) {
    for (const c of this._children) c._parent = null;
    this._children = [];
    this.append(...nodes);
  }
  remove() {
    const parent = this._parent;
    if (parent === null) return;
    const index = parent._children.indexOf(this);
    if (index >= 0) parent._children.splice(index, 1);
    this._parent = null;
  }
  contains(node) {
    // Контракт Node.contains — как в браузере (SUMWOLF-92): null → false, не
    // Node → TypeError. Node в этом DOM — тот, у кого есть nodeType (элемент,
    // документ, текст); window — только EventTarget, nodeType у него нет, и
    // keydown с target = window роняет capture-гард экранов TypeError-ом —
    // смоук обязан падать так же, как браузер, а не прощать.
    if (node === null) return false;
    if (typeof node.nodeType !== 'number') {
      throw new TypeError("Failed to execute 'contains' on 'Node': parameter 1 is not of type 'Node'.");
    }
    for (let n = node; n !== null; n = n._parent) if (n === this) return true;
    return false;
  }
  get textContent() {
    return this._children.map((c) => (c instanceof FakeElement ? c.textContent : c.data)).join('');
  }
  set textContent(value) {
    const text = String(value);
    this.replaceChildren(...(text === '' ? [] : [textNode(text)]));
  }
  setAttribute(name, value) {
    this._attrs.set(name, String(value));
    if (name === 'class') this.className = String(value);
  }
  getAttribute(name) {
    return this._attrs.get(name) ?? null;
  }
  get offsetWidth() {
    return 0;
  }
  get clientWidth() {
    return this._clientWidth ?? 0;
  }
  focus() {
    if (!this.disabled) document.activeElement = this;
  }
  blur() {
    if (document.activeElement === this) document.activeElement = document.body;
  }
  click() {
    this.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true }));
  }
  toString() {
    return `<${this.tagName.toLowerCase()} class="${this.className}">`;
  }
}

export class FakeCanvas extends FakeElement {
  constructor() {
    super('canvas');
    this.width = 300;
    this.height = 150;
    this.puts = 0;
    this.lastImage = null;
    const self = this;
    this._ctx = {
      createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: (image) => {
        self.lastImage = image;
        self.puts++;
      },
    };
  }
  getContext(type) {
    return type === '2d' ? this._ctx : null;
  }
}

/** Хранилище sessionStorage: Map на «вкладку» (токены комнаты, SUMWOLF-160). */
class FakeStorage {
  #map = new Map();
  getItem(key) {
    return this.#map.has(key) ? this.#map.get(key) : null;
  }
  setItem(key, value) {
    this.#map.set(String(key), String(value));
  }
  removeItem(key) {
    this.#map.delete(key);
  }
}

/**
 * Установить мини-DOM в globalThis. `href` — адрес страницы (дефолт — сервер
 * разработки vite); `href: null` — среда без location (запасной адрес релея).
 */
export function installDom({ href = 'http://localhost:5173/' } = {}) {
  const window = new FakeNode();
  const document = Object.assign(new FakeNode(), { nodeType: 9 });
  document._parent = window;
  const body = new FakeElement('body');
  body._parent = document;
  const head = new FakeElement('head');
  head._parent = document;
  document.body = body;
  document.head = head;
  document.activeElement = body;
  const created = [];
  document.createElement = (tag) => {
    const element = new FakeElement(tag);
    created.push(element);
    return element;
  };
  const find = (node, pred) => {
    for (const c of node._children) {
      if (!(c instanceof FakeElement)) continue;
      if (pred(c)) return c;
      const nested = find(c, pred);
      if (nested !== null) return nested;
    }
    return null;
  };
  document.getElementById = (id) => find(head, (el) => el.id === id) ?? find(body, (el) => el.id === id);
  document.querySelector = (selector) => {
    const match = /^#([\w-]+)$/.exec(selector);
    return match === null ? null : document.getElementById(match[1]);
  };
  const canvas = new FakeCanvas();
  canvas.id = 'game';
  canvas._clientWidth = 960; // k = 3 (DESIGN §4.1)
  body.appendChild(canvas);
  if (href !== null) window.location = { href };

  const clock = { now: 0 };
  const rafQueue = [];
  const storage = new FakeStorage();

  const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  define('window', window);
  define('document', document);
  define('performance', { now: () => clock.now });
  define('requestAnimationFrame', (cb) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  define('cancelAnimationFrame', () => {});
  define('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  define('sessionStorage', storage);

  /** Прогнать n кадров по dt мс; возвращает число вызванных колбэков rAF. */
  const step = (frames = 1, dtMs = 1000 / 60) => {
    let called = 0;
    for (let i = 0; i < frames; i++) {
      clock.now += dtMs;
      const queue = rafQueue.splice(0, rafQueue.length);
      for (const cb of queue) {
        cb(clock.now);
        called++;
      }
    }
    return called;
  };

  return { window, document, canvas, created, clock, step, storage };
}
