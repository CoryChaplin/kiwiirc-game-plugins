<template>
    <div>
        <!-- The menu is moved out of the header on mount (see mounted()): it must stay
             the FIRST child so Vue never uses it as an insertion reference. -->
        <ul
            v-show="open && showButton"
            ref="menu"
            class="games-dropdown-menu"
            :style="{ top: menuTop + 'px', right: menuRight + 'px' }"
        >
            <li
                v-for="game in enabledGames"
                :key="game.id"
                class="games-dropdown-item"
                @click="launchGame(game.id)"
            >
                <i class="games-dropdown-item__icon" v-html="game.icon"></i>{{ game.label }}
            </li>
        </ul>
        <div v-if="showButton">
            <a
                :title="$t('kiwi-games:dropdown_title')"
                class="games-dropdown-button"
                role="button"
                tabindex="0"
                @click="toggleDropdown"
                @keydown.enter.space.prevent="toggleDropdown"
            >🎮</a>
        </div>
    </div>
</template>

<script>
/* global kiwi:true */
import { BUILD_GAMES } from '../../../build-features.js';
import { getGameConfig, getPluginSettings } from '../pluginConfig.js';

const tttSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">'
    + '<line x1="8" y1="2" x2="8" y2="22"/><line x1="16" y1="2" x2="16" y2="22"/>'
    + '<line x1="2" y1="8" x2="22" y2="8"/><line x1="2" y1="16" x2="22" y2="16"/>'
    + '<line x1="1.5" y1="1.5" x2="6" y2="6"/><line x1="6" y1="1.5" x2="1.5" y2="6"/>'
    + '<circle cx="12" cy="12" r="1.8"/>'
    + '<line x1="18" y1="18" x2="22.5" y2="22.5"/><line x1="22.5" y1="18" x2="18" y2="22.5"/>'
    + '</svg>';

const c4Svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'
    + '<circle cx="6" cy="18" r="2.5" fill="currentColor"/>'
    + '<circle cx="10" cy="14" r="2.5" fill="currentColor"/>'
    + '<circle cx="14" cy="10" r="2.5" fill="currentColor"/>'
    + '<circle cx="18" cy="6" r="2.5" fill="currentColor"/>'
    + '</svg>';

const bsSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M3 16L6 18.5H18L21 16H3Z"/>'
    + '<path d="M6.5 16V11H17.5V16"/>'
    + '<rect x="9" y="7" width="6" height="4" rx="1"/>'
    + '<line x1="12" y1="7" x2="12" y2="4.5"/>'
    + '<line x1="15" y1="12.5" x2="19.5" y2="10.5"/>'
    + '<line x1="9" y1="12.5" x2="4.5" y2="10.5"/>'
    + '<line x1="6.5" y1="13.5" x2="17.5" y2="13.5"/>'
    + '<line x1="12" y1="11" x2="12" y2="16"/>'
    + '<path d="M4 20C5 19.2 6 19.2 7 20"/>'
    + '<path d="M9 20C10 19.2 11 19.2 12 20"/>'
    + '<path d="M14 20C15 19.2 16 19.2 17 20"/>'
    + '</svg>';
const chSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">'
    + '<path d="M8 4h8v2h-2v3h2v2h-2v2.6l2.9 4.4H7.1L10 13.6V11H8V9h2V6H8V4z"/>'
    + '<rect x="6" y="19.2" width="12" height="1.8" rx="0.9"/>'
    + '</svg>';

const pictSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor"><path d="M5.6 11.6l-1.2-1.2c-0.8-0.2-2-0.1-2.7 1-0.8 1.1-0.3 2.8-1.7 4.6 0 0 3.5 0 4.8-1.3 1.2-1.2 1.2-2.2 1-3l-0.2-0.1z"/><path d="M5.8 8.1c-0.2 0.3-0.5 0.7-0.7 1 0 0.2-0.1 0.3-0.2 0.4l1.5 1.5c0.1-0.1 0.3-0.2 0.4-0.3 0.3-0.2 0.7-0.4 1-0.7 0.4 0 0.6-0.2 0.8-0.4l-2.2-2.2c-0.2 0.2-0.4 0.4-0.6 0.7z"/><path d="M15.8 0.2c-0.3-0.3-0.7-0.3-1-0.1 0 0-3 2.5-5.9 5.1-0.4 0.4-0.7 0.7-1.1 1-0.2 0.2-0.4 0.4-0.6 0.5l2.1 2.1c0.2-0.2 0.4-0.4 0.5-0.7 0.3-0.4 0.6-0.7 0.9-1.1 2.5-3 5.1-5.9 5.1-5.9 0.3-0.2 0.3-0.6 0-0.9z"/></svg>';

/* global __KIWI_BUILD_GAME_BATTLESHIP__, __KIWI_BUILD_GAME_CHESS__, __KIWI_BUILD_GAME_CONNECTFOUR__, __KIWI_BUILD_GAME_TICTACTOE__, __KIWI_BUILD_GAME_PICTIONARY__ */
const GAME_DEFS = [
    __KIWI_BUILD_GAME_BATTLESHIP__ && { id: 'battleship', labelKey: 'dropdown_battleship', icon: bsSvg },
    __KIWI_BUILD_GAME_CHESS__ && { id: 'chess', labelKey: 'dropdown_chess', icon: chSvg },
    __KIWI_BUILD_GAME_CONNECTFOUR__ && { id: 'connectfour', labelKey: 'dropdown_connectfour', icon: c4Svg },
    __KIWI_BUILD_GAME_TICTACTOE__ && { id: 'tictactoe', labelKey: 'dropdown_tictactoe', icon: tttSvg },
    __KIWI_BUILD_GAME_PICTIONARY__ && { id: 'pictionary', labelKey: 'dropdown_pictionary', icon: pictSvg },
].filter(Boolean);

export default {
    data() {
        return { open: false, count: 0, menuTop: 0, menuRight: 0 };
    },
    computed: {
        showButton() {
            // eslint-disable-next-line no-unused-expressions
            this.count;

            /* eslint-disable no-undef */
            let buffer = kiwi.state.getActiveBuffer();
            let network = kiwi.state.getActiveNetwork();
            /* eslint-enable no-undef */

            if (!buffer || !network) return false;
            if (network.nick === buffer.name) return false;
            if (!GAME_DEFS.length) return false;
            return true;
        },
        enabledGames() {
            const settings = getPluginSettings();
            return GAME_DEFS
                .filter(({ id }) => {
                    if (!BUILD_GAMES[id]) return false;
                    const cfg = getGameConfig(id, settings);
                    return cfg.enabled && cfg.button;
                })
                .map(({ id, labelKey, icon }) => ({
                    id,
                    icon,
                    label: this.$t('kiwi-games:' + labelKey),
                }));
        },
    },
    mounted() {
        this.listen(kiwi, 'plugin-kiwi-games.update-button', () => {
            this.count++;
        });
        // The header (.kiwi-header-options has overflow:hidden) clips or hides a
        // position:fixed descendant in Safari, so the menu never shows up there.
        // Render it outside the header, under .kiwi-wrap (keeps the theme's font).
        const menu = this.$refs.menu;
        (this.$el.closest('.kiwi-wrap') || document.body).appendChild(menu);

        this._closeOnOutside = (e) => {
            if (this.open && !this.$el.contains(e.target) && !menu.contains(e.target)) {
                this.open = false;
            }
        };
        document.addEventListener('click', this._closeOnOutside, true);
    },
    beforeDestroy() {
        document.removeEventListener('click', this._closeOnOutside, true);
        const menu = this.$refs.menu;
        if (menu && menu.parentNode) {
            menu.parentNode.removeChild(menu);
        }
    },
    methods: {
        toggleDropdown(event) {
            if (this.open) {
                this.open = false;
                return;
            }
            const rect = event.currentTarget.getBoundingClientRect();
            this.menuTop = rect.bottom + 4;
            this.menuRight = window.innerWidth - rect.right;
            this.open = true;
        },
        launchGame(gameId) {
            this.open = false;
            /* eslint-disable no-undef */
            const buffer = kiwi.state.getActiveBuffer();
            const network = kiwi.state.getActiveNetwork();
            /* eslint-enable no-undef */
            if (!network || !buffer) return;
            const evt = { handled: false, params: [buffer.name] };
            const ctx = { network, buffer };
            kiwi.emit(`input.command.${gameId}`, evt, gameId, buffer.name, ctx);
        },
    },
};
</script>

<style>
.games-dropdown-button {
    font-size: 20px;
    padding: 0 5px;
    /* Safari (esp. iOS) only synthesises a click on "clickable" elements — this <a>
       has no href, so without cursor:pointer a tap fires nothing and the menu never
       opens. cursor:pointer (plus role/tabindex on the element) makes it interactive. */
    cursor: pointer;
}

.games-dropdown-menu {
    position: fixed;
    z-index: 9999;
    list-style: none;
    margin: 0;
    padding: 4px 0;
    background: var(--brand-default-bg, #fff);
    color: var(--brand-default-fg, #333);
    border: 1px solid var(--comp-border, #ccc);
    border-radius: 4px;
    box-shadow: 0 2px 8px var(--brand-shadow, rgba(0, 0, 0, 0.15));
    min-width: 150px;
    /* Absolute size to escape font-size: 0.8em inherited header */
    font-size: 14px;
    font-weight: normal;
}

/* Caret pointing up toward the trigger button */
.games-dropdown-menu::before,
.games-dropdown-menu::after {
    content: '';
    position: absolute;
    right: 10px;
    border-left: 6px solid transparent;
    border-right: 6px solid transparent;
}
.games-dropdown-menu::before {
    top: -7px;
    border-bottom: 7px solid var(--comp-border, #ccc);
}
.games-dropdown-menu::after {
    top: -6px;
    border-bottom: 6px solid var(--brand-default-bg, #fff);
}

.games-dropdown-item {
    display: flex;
    align-items: center;
    padding: 7px 14px;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s;
}

.games-dropdown-item:hover {
    background: var(--comp-header-bg, #eee);
}

.games-dropdown-item__icon {
    width: 24px;
    height: 24px;
    margin-right: 8px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 18px;
    line-height: 1;
}

.games-dropdown-item__icon svg {
    width: 24px;
    height: 24px;
}
</style>
