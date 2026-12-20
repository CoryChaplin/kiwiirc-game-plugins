<template>
    <div class="kiwi-games-note">
        <div class="inline-note block info">
            <i :class="'ic fa fa-' + icon" aria-hidden="true" />
            <span>
                <span v-html="html" />
                <button
                    v-if="act"
                    type="button"
                    class="btn-ghost sm kiwi-games-note__act"
                    @click="run"
                >{{ act }}</button>
            </span>
        </div>
    </div>
</template>

<script>
// A note in a conversation, with at most one action. `html` comes escaped from the caller.
export default {
    props: {
        icon: { type: String, default: 'shield' },
        html: { type: String, required: true },
        act: { type: String, default: '' },
        run: { type: Function, default: () => {} },
    },
};
</script>

<style>
.kiwi-games-note {
    padding: 4px 12px 8px;
}

/* Kiwi does not reset buttons: the font would be the browser's. */
.kiwi-games-note__act {
    display: inline-flex;
    align-items: center;
    margin-top: 6px;
    font-family: inherit;
}
</style>
