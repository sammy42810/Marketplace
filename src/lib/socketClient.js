import {io} from 'socket.io-client';
import {getClientAuth} from './firebaseClient';

let socket = null;

// serverTime - Date.now(), in ms. Stays 0 until the first connect.
let clockOffset = 0;
let clockSynced = false;
const clockListeners = new Set();

function setClockOffset(offset) {
  clockOffset = offset;
  clockSynced = true;
  clockListeners.forEach((listener) => listener(offset));
}

// One shared connection per browser tab. `auth` is a function so every reconnect
// sends a fresh ID token (they expire after an hour).
export function getSocket() {
  if (!socket) {
    socket = io({
      autoConnect: false,
      auth: async (callback) => {
        const token = await getClientAuth()?.currentUser?.getIdToken();
        callback({token});
      }
    });

    // The server sends its clock as soon as we connect. That alone is off by the one-way
    // latency, so follow up with a ping and assume the reply took half the round trip.
    socket.on('clock', ({serverTime}) => {
      if (typeof serverTime !== 'number') return;
      setClockOffset(serverTime - Date.now());
      syncClock();
    });
  }
  return socket;
}

// Measures the offset again with a ping. Call it now and then on long-lived pages, so a
// browser clock changed after connecting is corrected too. Does nothing while disconnected.
export function syncClock() {
  if (!socket?.connected) return;
  const sentAt = Date.now();
  socket.emit('ping', (reply) => {
    if (typeof reply?.serverTime !== 'number') return;
    const receivedAt = Date.now();
    setClockOffset(reply.serverTime + (receivedAt - sentAt) / 2 - receivedAt);
  });
}

// Current server time in ms. Use this, not Date.now(), for auction countdowns.
export function serverNow() {
  return Date.now() + clockOffset;
}

export function getClockOffset() {
  return clockOffset;
}

// False until the socket has connected once: the offset is still the 0 placeholder.
export function isClockSynced() {
  return clockSynced;
}

// Calls listener(offset) on every new measurement. Returns the unsubscribe function.
export function onClockSync(listener) {
  clockListeners.add(listener);
  return () => clockListeners.delete(listener);
}
