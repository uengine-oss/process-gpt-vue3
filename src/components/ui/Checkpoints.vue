<template>
    <v-sheet v-if="checkpoints" class="mt-3 pa-3 border border-success rounded activity-checkpoints-box">
        <v-row class="ma-0 pa-0 align-center">
            <div class="text-success font-weight-semibold">
                <v-icon class="mr-2">$success</v-icon>
                {{ $t('Checkpoints.checkpoints') }} ({{ checkedCount }}/{{ checkpoints ? checkpoints.length : 0 }})
            </div>
            <v-spacer></v-spacer>
            <div v-if="!allChecked && showWarning" class="text-warning font-weight-medium">
                <v-icon class="mr-1" size="small">mdi-alert</v-icon>
                {{ $t('Checkpoints.pleaseCheckAll') }}
            </div>
        </v-row>
        <!-- 에이전트의 결과가 체크포인트를 다 채우지 못해 초안으로 넘어온 할 일 — 무엇이 모자랐는지 먼저 읽는다 -->
        <div v-if="agentUnmetCount > 0" class="mt-2 text-body-2 text-warning" data-testid="checkpoint-agent-summary">
            <v-icon class="mr-1" size="small">mdi-robot-outline</v-icon>
            {{ $t('Checkpoints.agentHandedOver', { total: agentTotal, unmet: agentUnmetCount }) }}
        </div>
        <div v-for="(checkpoint, index) in checkpoints" :key="index" class="mt-2">
            <v-checkbox v-model="checkpoint.checked" hide-details density="compact" color="success" :disabled="readOnly">
                <template v-slot:label>
                    <span class="text-body-1" style="line-height: 1.3">{{ checkpoint.name }}</span>
                </template>
            </v-checkbox>
            <div
                v-if="agentVerdicts[checkpoint.name]"
                class="checkpoint-agent-note text-caption"
                :class="agentVerdicts[checkpoint.name].met ? 'text-medium-emphasis' : 'text-warning'"
                data-testid="checkpoint-agent-note"
            >
                {{ agentVerdicts[checkpoint.name].met ? $t('Checkpoints.agentMet') : $t('Checkpoints.agentUnmet') }}
                <span v-if="agentVerdicts[checkpoint.name].note"> — {{ agentVerdicts[checkpoint.name].note }}</span>
            </div>
        </div>
    </v-sheet>
</template>

<script>
import { checkpointCheckOf, checkpointVerdicts } from '@/shared/checkpointCheck/index.js';

export default {
    props: {
        workItem: {
            type: Object,
            default: function () {
                return {};
            }
        }
    },
    data: () => ({
        checkpoints: null,
        showWarning: false
    }),
    computed: {
        checkedCount() {
            if (!this.checkpoints) return 0;
            return this.checkpoints.filter((checkpoint) => checkpoint.checked).length;
        },
        allChecked() {
            if (!this.checkpoints) return true;
            return this.checkpoints.every((checkpoint) => checkpoint.checked);
        },
        readOnly() {
            return this.workItem.worklist.status === 'COMPLETED' || this.workItem.worklist.status === 'DONE';
        },
        // 에이전트의 판단(초안의 checkpointCheck)은 사람이 검토하는 동안만 보인다. 체크는 그대로 사람이 한다.
        agentCheck() {
            if (this.readOnly) return null;
            return checkpointCheckOf(this.workItem && this.workItem.raw);
        },
        agentVerdicts() {
            return checkpointVerdicts(this.agentCheck, (this.checkpoints || []).map((checkpoint) => checkpoint.name));
        },
        agentTotal() {
            return this.agentCheck ? this.agentCheck.met.length + this.agentCheck.unmet.length : 0;
        },
        agentUnmetCount() {
            return this.agentCheck ? this.agentCheck.unmet.length : 0;
        }
    },
    watch: {
        workItem(newVal) {
            if (newVal && newVal.activity && newVal.activity.checkpoints) {
                if (this.readOnly) {
                    this.checkpoints = newVal.activity.checkpoints.map((checkpoint) => ({
                        name: checkpoint,
                        checked: true
                    }));
                } else {
                    this.checkpoints = newVal.activity.checkpoints.map((checkpoint) => ({
                        name: checkpoint,
                        checked: false
                    }));
                }
            }
        }
    },
    created() {
        if (this.workItem && this.workItem.activity.checkpoints) {
            if (this.readOnly) {
                this.checkpoints = this.workItem.activity.checkpoints.map((checkpoint) => ({
                    name: checkpoint,
                    checked: true
                }));
            } else {
                this.checkpoints = this.workItem.activity.checkpoints.map((checkpoint) => ({
                    name: checkpoint,
                    checked: false
                }));
            }
        }
    }
};
</script>

<style scoped>
/* 체크 상자 글자 줄에 맞춘 들여쓰기 — 판단은 그 항목 바로 아래 작게 */
.checkpoint-agent-note {
    margin-left: 40px;
    line-height: 1.4;
}
</style>
