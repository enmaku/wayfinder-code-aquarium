<template>
  <!-- eslint-disable-next-line vue/no-v-html -- sanitized by DOMPurify in renderMarkdown -->
  <div class="wf-markdown" v-html="html" />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { renderMarkdown } from '../utils/markdown'

defineOptions({ name: 'MarkdownBody' })

const props = defineProps<{ source: string }>()
const html = computed(() => renderMarkdown(props.source))
</script>
