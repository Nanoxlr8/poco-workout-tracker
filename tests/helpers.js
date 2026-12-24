import { readFileSync } from 'node:fs';
import { openStore } from '../js/store.js';

export const fixture = name => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

/** In-memory localStorage; `failing` makes writes throw like a full disk. */
export class FakeStorage {
  failing = false;
  #map;
  constructor(entries = {}) { this.#map = new Map(Object.entries(entries)); }
  get length() { return this.#map.size; }
  key(i) { return [...this.#map.keys()][i] ?? null; }
  getItem(key) { return this.#map.get(key) ?? null; }
  setItem(key, value) {
    if (this.failing) throw new DOMException('full', 'QuotaExceededError');
    this.#map.set(key, String(value));
  }
}

/** A store on fake storage with a clock the test moves: clock.now = Date.parse(...). */
export async function testStore({ local = new FakeStorage(), at = '2026-12-23T18:00:00' } = {}) {
  const clock = { now: new Date(at).getTime() };
  const store = await openStore({ local, idb: null, now: () => clock.now });
  return { store, local, clock };
}

export const set = (reps, kg = null, more = {}) => ({ reps, kg, ...more });
