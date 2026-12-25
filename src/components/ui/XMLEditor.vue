<template>
    <div>
        <textarea class="xml-editor" v-model="localXml" @input="updateText" @change="changeBpmn"></textarea>
    </div>
</template>

<script>
export default {
    name: 'XMLEditor',
    data() {
        return {
            localXml: this.xml
        };
    },
    props: {
        xml: {
            type: String,
            required: true
        }
    },
    watch: {
        xml(newVal) {
            this.localXml = newVal;
        }
    },
    methods: {
        changeBpmn(newVal) {
            this.$emit('changeBpmn', this.localXml);
        }
    }
};
</script>

<style scoped>
.xml-editor {
    width: 100%;
    height: calc(100vh - 235px);
    font-family: monospace;
    font-size: 14px;
    box-sizing: border-box;
}
</style>
