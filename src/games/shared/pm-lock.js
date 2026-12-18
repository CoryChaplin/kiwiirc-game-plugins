import { gameIdFromEvent } from './game-loader.js';

/**
 * Kiwi's "block new private messages" setting only looks at PRIVMSG.
 * A game TAGMSG from someone with no open conversation (an invite) opened
 * a private buffer anyway. Drop it here, before any game sees it:
 * the inviter gets the usual "invite expired".
 *
 * Passes: an open conversation, a channel op shared with us or a network
 * operator (Kiwi's own exemption), a declared bot, the game master bot.
 */
export function installPmLock(kiwiApi, options) {
    const exempt = ((options && options.exemptNicks) || [])
        .filter(Boolean)
        .map((n) => String(n).toLowerCase());

    // 'irc.raw' runs before 'irc.raw.TAGMSG': marking it handled stops it there.
    kiwiApi.on('irc.raw', (command, event, network) => {
        if (command !== 'TAGMSG' || !event || !network) return;
        if (!kiwiApi.state.setting('buffers.block_pms')) return;
        if (!event.nick || event.nick === network.nick) return;
        if (!event.params || event.params[0] !== network.nick) return;
        if (!gameIdFromEvent(event)) return;

        if (kiwiApi.state.getBufferByName(network.id, event.nick)) return;
        if (exempt.includes(event.nick.toLowerCase())) return;
        const tags = event.tags || {};
        if (tags.bot !== undefined || tags['draft/bot'] !== undefined) return;
        if (network.isNickExemptFromPmBlocks(event.nick) === true) return;

        event.handled = true;
    });
}
