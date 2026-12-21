// Background worker wrapper
import { handle } from './core.js';
self.onmessage = (e) => handle(e.data, (msg, transfer) => self.postMessage(msg, transfer || []));
