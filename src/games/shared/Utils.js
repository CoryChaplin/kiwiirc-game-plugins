// kiwi is injected as a global via webpack ProvidePlugin (src/kiwi-runtime.js)

export function incrementUnread(buffer) {
    const activeBuffer = kiwi.state.getActiveBuffer();
    if (activeBuffer && activeBuffer !== buffer) {
        buffer.incrementFlag('unread');
    }
}

/*
 * Private game messages carry a sequence number ("_s": "<epoch>:<n>"), so that a move resent after
 * a pause (common-channel.js) is dropped by a receiver that already has it. The epoch changes at
 * each page load: a reloaded sender starts again from 1 without being taken for a repeat.
 * While a conversation is held (paused), its messages wait here, in order.
 */
const EPOCH = Math.random().toString(36).slice(2, 8);
const LOG_SIZE = 30;
const peers = new Map(); // net.id|target|tag → { n, log: [{ time, data }], held: null | { since, queue } }

function peerOf(network, target, tag) {
    const key = network.id + '|' + String(target).toLowerCase() + '|' + tag;
    let peer = peers.get(key);
    if (!peer) {
        peer = { n: 0, log: [], held: null };
        peers.set(key, peer);
    }
    return peer;
}

function rawSend(network, target, data, tag) {
    const msg = new network.ircClient.Message('TAGMSG', target);
    msg.prefix = network.nick;
    msg.tags[tag] = JSON.stringify(data);
    network.ircClient.raw(msg);
}

export function sendData(network, target, data, tag) {
    const isPeer = data && typeof data === 'object' && !Array.isArray(data) &&
        !(network.isChannelName && network.isChannelName(target));
    if (!isPeer) {
        rawSend(network, target, data, tag);
        return;
    }
    const peer = peerOf(network, target, tag);
    peer.n += 1;
    const sent = Object.assign({}, data, { _s: EPOCH + ':' + peer.n });
    if (peer.held) {
        peer.held.queue.push(sent);
        return;
    }
    peer.log.push({ time: Date.now(), data: sent });
    if (peer.log.length > LOG_SIZE) peer.log.shift();
    rawSend(network, target, sent, tag);
}

// A control message (pause, resume): never held, never numbered.
export function sendControl(network, target, data, tag) {
    rawSend(network, target, data, tag);
}

// Hold the messages to `target`; those sent since `since` may not have arrived.
export function hold(network, target, tag, since) {
    const peer = peerOf(network, target, tag);
    if (!peer.held) peer.held = { since: since, queue: [] };
}

// Send again what may have been refused, then what waited. The receiver drops what it has.
export function release(network, target, tag) {
    const peer = peerOf(network, target, tag);
    if (!peer.held) return;
    const { since, queue } = peer.held;
    peer.held = null;
    const again = peer.log.filter((entry) => entry.time >= since).map((entry) => entry.data);
    again.concat(queue).forEach((data) => {
        if (queue.indexOf(data) !== -1) {
            peer.log.push({ time: Date.now(), data: data });
            if (peer.log.length > LOG_SIZE) peer.log.shift();
        }
        rawSend(network, target, data, tag);
    });
}

const seen = new Map(); // net.id|sender|tag → { epoch, n }

// Whether a received private game message is a repeat of one already handled.
export function isRepeat(network, sender, tag, data) {
    const s = data && typeof data._s === 'string' ? data._s.split(':') : null;
    if (!s || s.length !== 2) return false;
    const n = parseInt(s[1], 10);
    const key = network.id + '|' + String(sender).toLowerCase() + '|' + tag;
    const last = seen.get(key);
    if (last && last.epoch === s[0] && n <= last.n) return true;
    seen.set(key, { epoch: s[0], n: n });
    return false;
}
