import { Chess, think } from './engine.js';
// Runs off the main thread so the statues never freeze
onmessage = e => { const c = new Chess(); for (const u of e.data.moves) c.play(c.find(u)); postMessage({ id: e.data.id, move: think(c, e.data.level) }); };
