/* global kiwi:true */

import GameNote from './components/GameNote.vue';
import { t } from './locales.js';
import { hold, isRepeat, release, sendControl } from './Utils.js';

/**
 * When the server refuses a game message because of the other person's user modes: +c (only
 * people who share a channel) or +R (only registered nicks). The server does not know a game is
 * on, so each player learns what concerns them:
 *
 * - an invite refused (531 / 477): the inviter reads why, instead of "the invite expired";
 * - she has +c and invites someone she shares no channel with: she is told before it is sent;
 * - a private game whose last shared channel goes: paused on both sides, then resumed when a
 *   channel is shared again, with the moves that may have been refused sent again (the receiver
 *   drops those it already has, by their sequence number).
 *
 * The side with +c sees the cut in its member lists and tells the other (its messages still
 * pass); the other side also pauses on a refusal. No dependency on the Safe place: « Régler »
 * appears only when something listens to `safespace.open`. A pause is announced with
 * `plugin-kiwi-games.pause` ({ network, nick, paused }), so that another note about the same
 * cut can step aside: one message is enough.
 *
 * Each game script installs it for its own tag and its own games.
 */

const INVITE_WINDOW_MS = 10000;
const RESEND_BEFORE_CUT_MS = 5000;

function same(a, b) {
    return String(a || '').toLowerCase() === String(b || '').toLowerCase();
}

function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[c]);
}

function hasListener(name) {
    return typeof kiwi.listeners === 'function' && kiwi.listeners(name).length > 0;
}

function channels(network) {
    return network.buffers.filter((b) => b.isChannel() && b.joined);
}

function shares(network, nick) {
    return channels(network).some((b) => b.hasNick(nick));
}

function listsKnown(network) {
    return channels(network).every((b) => Object.keys(b.users).length > 0);
}

function ownPlusC(network) {
    const user = network.ircClient && network.ircClient.user;
    return !!(user && user.modes && user.modes.has('c'));
}

function removeMessage(buffer, message) {
    const obj = buffer && buffer.messagesObj;
    const idx = obj ? obj.messages.indexOf(message) : -1;
    if (idx === -1) return;
    obj.messages.splice(idx, 1);
    delete obj.messageIds[message.id];
    buffer.message_count++;
}

let Note = null;

function addNote(buffer, icon, title, text, action) {
    Note = Note || kiwi.Vue.extend(GameNote);
    return kiwi.state.addMessage(buffer, {
        time: Date.now(),
        nick: '',
        message: '',
        type: 'kiwi_games_note',
        template: Note,
        templateProps: {
            icon: icon,
            html: '<b>' + escapeHtml(title) + '</b> ' + escapeHtml(text),
            act: action ? action.label : '',
            run: action ? action.run : () => {},
        },
    });
}

function settingsAction() {
    if (!hasListener('safespace.open')) return null;
    return { label: t('common_ss_settings'), run: () => kiwi.emit('safespace.open', { depuis: 'jeu' }) };
}

// The server's refusal of a private message, or null: { target, mode: 'c' | 'R' }.
function refusalOf(command, params, network) {
    if ((command !== '531' && command !== '477') || !params || params.length < 3) return null;
    const target = params[1];
    const text = String(params[params.length - 1] || '');
    if (!target || (network.isChannelName && network.isChannelName(target))) return null;
    if (command === '531') {
        return /deaf_commonchan/i.test(text) && !/invite/i.test(text) ? { target: target, mode: 'c' } : null;
    }
    return { target: target, mode: 'R' };
}

/**
 * options:
 *   tag      the game's TAGMSG tag
 *   games    () => { [remoteNick]: game } for private games that can be paused, or null
 */
export function installCommonChannel(kiwiApi, options) {
    const tag = options.tag;
    const invites = new Map(); // net.id|nick → { time, buffer, cancel }
    const pauses = new Map(); // net.id|nick → { paused, cutAt, note }

    const keyOf = (network, nick) => network.id + '|' + String(nick).toLowerCase();

    function gameWith(nick) {
        const games = options.games ? options.games() : null;
        if (!games) return null;
        const key = Object.keys(games).find((k) => same(k, nick));
        const game = key ? games[key] : null;
        return game && game.getShowGame() && !game.getGameOver() ? game : null;
    }

    function stateOf(network, nick) {
        const key = keyOf(network, nick);
        if (!pauses.has(key)) pauses.set(key, { paused: false, cutAt: 0, note: null });
        return pauses.get(key);
    }

    function pause(network, nick, st) {
        if (st.paused) return;
        st.paused = true;
        hold(network, nick, tag, (st.cutAt || Date.now()) - RESEND_BEFORE_CUT_MS);
        const buffer = kiwiApi.state.getOrAddBufferByName(network.id, nick);
        const action = ownPlusC(network) ? settingsAction() : null;
        st.note = addNote(buffer, 'pause-circle', t('common_pause_title'), t('common_pause_text'), action);
        kiwiApi.emit('plugin-kiwi-games.pause', { network: network, nick: nick, paused: true });
    }

    function resume(network, nick, st, tell) {
        if (!st.paused) return;
        st.paused = false;
        st.cutAt = 0;
        if (tell) sendControl(network, nick, { cmd: '_resume' }, tag);
        release(network, nick, tag);
        kiwiApi.emit('plugin-kiwi-games.pause', { network: network, nick: nick, paused: false });
        const buffer = kiwiApi.state.getBufferByName(network.id, nick);
        if (!buffer) return;
        removeMessage(buffer, st.note);
        st.note = null;
        kiwiApi.state.addMessage(buffer, { nick: '*', message: t('common_resume'), type: 'message' });
    }

    function check(network, nick) {
        const st = pauses.get(keyOf(network, nick));
        if (!gameWith(nick)) {
            // The game ended while paused: nothing left to resume.
            if (st && st.paused) {
                st.paused = false;
                release(network, nick, tag);
                kiwiApi.emit('plugin-kiwi-games.pause', { network: network, nick: nick, paused: false });
            }
            return;
        }
        const s = stateOf(network, nick);
        if (shares(network, nick)) {
            if (s.paused) resume(network, nick, s, true);
            s.cutAt = 0;
            return;
        }
        if (!listsKnown(network)) return;
        if (!s.cutAt) s.cutAt = Date.now();
        // With +c, she cannot receive his moves any more: pause and tell him (her messages pass).
        if (!s.paused && ownPlusC(network)) {
            pause(network, nick, s);
            sendControl(network, nick, { cmd: '_pause' }, tag);
        }
    }

    function checkAll(network) {
        const games = options.games ? options.games() : null;
        if (!games) return;
        Object.keys(games).forEach((nick) => check(network, nick));
    }

    // After Kiwi has updated its member lists.
    function later(network, nick) {
        setTimeout(() => (same(nick, network.nick) ? checkAll(network) : check(network, nick)), 0);
    }

    if (options.games) {
        kiwiApi.on('irc.part', (event, network) => event && network && later(network, event.nick));
        kiwiApi.on('irc.kick', (event, network) => event && network && later(network, event.kicked));
        kiwiApi.on('irc.join', (event, network) => event && network && later(network, event.nick));
        kiwiApi.on('irc.userlist', (event, network) => network && setTimeout(() => checkAll(network), 0));
    }

    kiwiApi.on('irc.raw', (command, event, network) => {
        if (!event || !network) return;

        // Our tag, sent to us: control messages and repeats stop here, before the game.
        if (command === 'TAGMSG') {
            const raw = event.tags && event.tags[tag];
            if (!raw || raw.charAt(0) !== '{' || !event.params || !same(event.params[0], network.nick)) return;
            let data;
            try {
                data = JSON.parse(raw);
            } catch (e) {
                return;
            }
            // Any answer settles a pending invite: a later refusal is about something else.
            invites.delete(keyOf(network, event.nick));
            if (data.cmd === '_pause' || data.cmd === '_resume') {
                event.handled = true;
                if (!options.games || !gameWith(event.nick)) return;
                const st = stateOf(network, event.nick);
                if (data.cmd === '_pause') {
                    st.cutAt = st.cutAt || Date.now();
                    pause(network, event.nick, st);
                } else {
                    resume(network, event.nick, st, false);
                }
                return;
            }
            if (isRepeat(network, event.nick, tag, data)) event.handled = true;
            return;
        }

        const refusal = refusalOf(command, event.params, network);
        if (!refusal) return;
        const key = keyOf(network, refusal.target);

        const invite = invites.get(key);
        if (invite && Date.now() - invite.time < INVITE_WINDOW_MS && !gameWith(refusal.target)) {
            invites.delete(key);
            event.handled = true;
            if (invite.cancel) invite.cancel();
            const register = refusal.mode === 'R' && hasListener('account.register.show');
            addNote(
                invite.buffer,
                'shield',
                t('common_invite_refused', { nick: refusal.target }),
                t(refusal.mode === 'R' ? 'common_invite_refused_r' : 'common_invite_refused_c'),
                register ? { label: t('common_register'), run: () => kiwi.emit('account.register.show') } : null
            );
            return;
        }

        // A move refused in a private game: the last shared channel is gone on the server's side.
        if (refusal.mode === 'c' && gameWith(refusal.target) && !shares(network, refusal.target)) {
            event.handled = true;
            const st = stateOf(network, refusal.target);
            st.cutAt = st.cutAt || Date.now();
            pause(network, refusal.target, st);
        }
    });

    return {
        /**
         * Before an invite: with +c and no shared channel, the other could not answer. Says so in
         * the conversation and returns false. Only when the Safe place is there to explain it.
         */
        canInvite(network, nick) {
            if (!ownPlusC(network) || !hasListener('safespace.open')) return true;
            if (shares(network, nick) || !listsKnown(network)) return true;
            const buffer = kiwiApi.state.getOrAddBufferByName(network.id, nick);
            addNote(
                buffer,
                'shield',
                t('common_cannot_accept', { nick: nick }),
                t('common_cannot_accept_text'),
                settingsAction()
            );
            return false;
        },
        // After an invite is sent: a refusal from the server replaces "the invite expired".
        trackInvite(network, nick, buffer, cancel) {
            invites.set(keyOf(network, nick), { time: Date.now(), buffer: buffer, cancel: cancel });
        },
    };
}
