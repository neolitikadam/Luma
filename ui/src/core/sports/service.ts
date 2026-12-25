/** The one sports store of the running app. */
import { store } from '../../native.ts';
import { createSportsStore, delay } from './store.ts';
import { createSportsDb, pacedGet } from './thesportsdb.ts';

export const sports = createSportsStore(createSportsDb(pacedGet((url, init) => fetch(url, init), Date.now, delay), Date.now), store);
