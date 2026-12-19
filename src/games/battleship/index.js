import * as Utils from './libs/Utils.js';
import GameComponent from './components/GameComponent.vue';
import { t } from '../shared/locales.js';
import { installCommonChannel } from '../shared/common-channel.js';
import { announceGameStart, completeGame } from '../shared/reportGameResult.js';

// Long enough for a receiving client to look up an unknown inviter (up to 5 s).
const INVITE_TIMEOUT_MS = 6000;

function reportBattleshipResult(network, game) {
    if (!game) return;
    completeGame(network, {
        game: 'battleship',
        players: [game.getLocalPlayer(), game.getRemotePlayer()],
        winner: game.getGameWinner() || null,
    });
}

export function init(kiwi, config) {
    const cfg = { button: true, command: true, ...config };
    const common = installCommonChannel(kiwi, { tag: Utils.TAG, games: Utils.getGames });
    let mediaViewerOpen = false;

    function inviteToBattleship(network, targetNick, errorBuffer) {
        const nick = (targetNick || '').trim();
        if (!nick) {
            kiwi.state.addMessage(errorBuffer, { nick: '*', message: t('bs_usage'), type: 'error' });
            return;
        }
        if (nick === network.nick) {
            kiwi.state.addMessage(errorBuffer, { nick: '*', message: t('bs_cannot_invite_self'), type: 'error' });
            return;
        }
        const buffer = kiwi.state.getOrAddBufferByName(network.id, nick);
        if (!Utils.getGame(nick)) {
            Utils.newGame(network, network.nick, nick);
        }
        const game = Utils.getGame(nick);
        if ((game.getShowGame() && !game.getGameOver()) || game.getInviteSent()) {
            kiwi.state.addMessage(errorBuffer, { nick: '*', message: t('bs_already_active', { nick }), type: 'error' });
            return;
        }
        if (!common.canInvite(network, nick)) return;
        const feedbackBuffer = errorBuffer || buffer;
        game.setInviteSent(true);
        if (!game.getInviteTimeout()) {
            game.setInviteTimeout(window.setTimeout(() => {
                game.setInviteTimeout(null);
                game.setInviteSent(false);
                kiwi.state.addMessage(feedbackBuffer, { nick: '*', message: t('bs_invite_timeout', { nick }), type: 'message' });
            }, INVITE_TIMEOUT_MS));
        }
        Utils.sendData(network, nick, { cmd: 'invite' });
        common.trackInvite(network, nick, feedbackBuffer, () => {
            window.clearTimeout(game.getInviteTimeout());
            game.setInviteTimeout(null);
            game.setInviteSent(false);
        });
        kiwi.emit('plugin-kiwi-games.game-proposed', { game: 'battleship' });
        kiwi.state.addMessage(feedbackBuffer, { nick: '*', message: t('bs_invite_sent', { nick }), type: 'message' });
    }

    if (cfg.command) {
        kiwi.on('input.command.battleship', (eventObj, command, params, context) => {
            eventObj.handled = true;
            const { network, buffer } = context;
            if (!network || !buffer) return;
            inviteToBattleship(network, params, buffer);
        });
    }

    kiwi.on('irc.raw.TAGMSG', (command, event, network) => {
        if (
            event.params[0] !== network.nick ||
            event.nick === network.nick ||
            !event.tags['+kiwiirc.com/bs'] ||
            event.tags['+kiwiirc.com/bs'].charAt(0) !== '{'
        ) {
            return;
        }
        let data;
        try {
            data = JSON.parse(event.tags['+kiwiirc.com/bs']);
        } catch (_) {
            return;
        }
        let buffer = kiwi.state.getOrAddBufferByName(network.id, event.nick);
        let game = Utils.getGame(event.nick);

        if (data.cmd !== 'invite' && !game) {
            return;
        }

        switch (data.cmd) {
        case 'invite': {
            if (!game) {
                Utils.newGame(network, network.nick, event.nick);
            }
            game = Utils.getGame(event.nick);
            game.setShowInvite(true);
            kiwi.emit('plugin-battleship.update-button');
            kiwi.state.addMessage(buffer, {
                nick: '*',
                message: t('bs_invite_received'),
                type: 'message',
            });
            Utils.sendData(network, event.nick, { cmd: 'invite_received' });
            if (!mediaViewerOpen && kiwi.state.getActiveBuffer().name === event.nick) {
                kiwi.emit('mediaviewer.show', { component: GameComponent });
            }
            break;
        }
        case 'invite_received': {
            let inviteTimeout = game.getInviteTimeout();
            if (inviteTimeout) {
                window.clearTimeout(inviteTimeout);
                game.setInviteTimeout(null);
            }
            break;
        }
        case 'invite_accepted': {
            kiwi.state.addMessage(buffer, {
                nick: '*',
                message: t('bs_invite_accepted', { nick: event.nick }),
                type: 'message',
            });
            game.startGame(data.startPlayer);
            game.setInviteSent(false);
            announceGameStart(network, {
                game: 'battleship',
                players: [game.getLocalPlayer(), game.getRemotePlayer()],
            });
            if (!mediaViewerOpen && kiwi.state.getActiveBuffer().name === game.getRemotePlayer()) {
                kiwi.emit('mediaviewer.show', { component: GameComponent });
            }
            break;
        }
        case 'invite_declined': {
            kiwi.state.addMessage(buffer, {
                nick: '*',
                message: t('bs_invite_declined', { nick: event.nick }),
                type: 'message',
            });
            game.setInviteSent(false);
            break;
        }
        case 'placement_ready': {
            game.setOpponentReady();
            break;
        }
        case 'fire': {
            if (typeof data.row !== 'number' || typeof data.col !== 'number') {
                break;
            }
            if (game.getGameTurn() !== data.turn) {
                if (data.turn < game.getGameTurn() || game.getGameOver()) {
                    break;
                }
                game.setGameOver(true);
                let message = t('common_turn_out_of_sync');
                game.setGameMessage(message);
                Utils.sendData(network, game.getRemotePlayer(), { cmd: 'error', message: message });
                break;
            }
            const result = game.processIncomingFire(data.row, data.col);
            if (!result.valid) {
                if (result.duplicate) {
                    break;
                }
                game.setGameOver(true);
                let message = t('common_turn_out_of_sync');
                game.setGameMessage(message);
                Utils.sendData(network, game.getRemotePlayer(), { cmd: 'error', message: message });
                break;
            }
            if (result.allSunk) {
                game.setWinner(event.nick);
                reportBattleshipResult(network, game);
            }
            Utils.sendData(network, game.getRemotePlayer(), {
                cmd: 'fire_result',
                row: data.row,
                col: data.col,
                turn: data.turn,
                hit: result.hit,
                sunk: result.sunk,
                allSunk: result.allSunk,
                fleetCells: result.allSunk ? game.getFleetCellsForReveal() : null,
            });
            if (!result.allSunk) {
                game.incrementGameTurn();
                game.setTurnMessage();
            }
            break;
        }
        case 'fire_result': {
            if (typeof data.row !== 'number' || typeof data.col !== 'number') {
                break;
            }
            if (game.getGameTurn() !== data.turn) {
                if (data.turn < game.getGameTurn() || game.getGameOver()) {
                    break;
                }
                game.clearFirePending();
                game.setGameOver(true);
                let message = t('common_turn_out_of_sync');
                game.setGameMessage(message);
                Utils.sendData(network, game.getRemotePlayer(), { cmd: 'error', message: message });
                break;
            }
            game.clearFirePending();
            game.applyFireResult(data.row, data.col, data.hit);
            game.setLastLocalShotResult(data.hit, data.sunk);
            if (data.allSunk) {
                game.applyFleetReveal(data.fleetCells);
                game.setWinner(game.getLocalPlayer());
                Utils.sendData(network, game.getRemotePlayer(), {
                    cmd: 'fleet_reveal',
                    fleetCells: game.getFleetCellsForReveal(),
                });
                reportBattleshipResult(network, game);
            } else {
                game.incrementGameTurn();
                game.setTurnMessage();
            }
            break;
        }
        case 'fleet_reveal': {
            game.applyFleetReveal(data.fleetCells);
            break;
        }
        case 'error': {
            if (game) {
                game.clearFirePending();
                game.setGameOver(true);
                game.setGameMessage(data.message);
            }
            break;
        }
        case 'terminate': {
            game.setGameOver(true);
            game.setGameMessage(t('bs_ended_by', { nick: event.nick }));
            kiwi.state.addMessage(buffer, {
                nick: '*',
                message: t('bs_remote_ended', { nick: event.nick }),
                type: 'message',
            });
            break;
        }
        default: {
            break;
        }
        }
        if (data.cmd && data.cmd !== 'invite_received') {
            Utils.incrementUnread(buffer);
        }
    });

    kiwi.on('mediaviewer.show', (url) => {
        mediaViewerOpen = url.component === GameComponent;
    });

    kiwi.on('mediaviewer.hide', (event) => {
        if (mediaViewerOpen && event && event.source === 'user') {
            let buffer = kiwi.state.getActiveBuffer();
            let game = Utils.getGame(buffer.name);
            if (game) {
                Utils.terminateGame(game);
            }
        }
        mediaViewerOpen = false;
    });

    kiwi.on('irc.nick', (event, network) => {
        if (event.nick === network.nick) {
            Object.keys(Utils.getGames()).forEach((key) => {
                let game = Utils.getGame(key);
                if (game) {
                    if (game.getStartPlayer() === event.nick) {
                        game.setStartPlayer(event.new_nick);
                    }
                    game.setLocalPlayer(event.new_nick);
                }
            });
            return;
        }
        let game = Utils.getGame(event.nick);
        if (game) {
            if (game.getStartPlayer() === event.nick) {
                game.setStartPlayer(event.new_nick);
            }
            game.setRemotePlayer(event.new_nick);
            Utils.setGame(event.new_nick, game);
            Utils.setGame(event.nick, null);
        }
    });

    kiwi.on('irc.quit', (event, network) => {
        if (event.nick === network.nick) {
            Object.keys(Utils.getGames()).forEach((key) => {
                let game = Utils.getGame(key);
                if (!game) {
                    return;
                }
                if (game.getShowGame() && !game.getGameOver()) {
                    Utils.terminateGame(game);
                } else if (game.getInviteSent() || game.getShowInvite()) {
                    Utils.removeGame(key);
                }
            });
            kiwi.emit('plugin-battleship.update-button');
            return;
        }
        let game = Utils.getGame(event.nick);
        if (!game) {
            return;
        }
        if (game.getShowGame() && !game.getGameOver()) {
            game.setGameOver(true);
            game.setGameMessage(t('bs_ended_by', { nick: event.nick }));
            let buffer = kiwi.state.getBufferByName(network.id, event.nick);
            if (buffer) {
                kiwi.state.addMessage(buffer, {
                    nick: '*',
                    message: t('bs_remote_ended', { nick: event.nick }),
                    type: 'message',
                });
            }
            Utils.removeGame(event.nick);
            kiwi.emit('plugin-battleship.update-button');
        } else if (game.getInviteSent() || game.getShowInvite()) {
            Utils.removeGame(event.nick);
            kiwi.emit('plugin-battleship.update-button');
        }
    });

    kiwi.state.$watch('ui.active_buffer', () => {
        let buffer = kiwi.state.getActiveBuffer();
        if (!buffer) return;
        let game = Utils.getGame(buffer.name);
        if (game && (game.getShowGame() || game.getShowInvite()) && !mediaViewerOpen) {
            kiwi.emit('mediaviewer.show', { component: GameComponent });
        } else if (!game && mediaViewerOpen) {
            kiwi.emit('mediaviewer.hide');
        }
    });
}
