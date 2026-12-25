<template>
    <div :style="containerStyle">
        <v-row style="height: 100%" class="ma-0">
            <v-col class="d-flex ma-0 pa-0" style="height: 100%">
                <v-card style="border-radius: 0px !important; border: none; height: 100%; position: relative" flat>
                    <v-row
                        v-if="isViewMode && isAdmin && !isMobile"
                        class="align-center"
                        style="
                            position: absolute;
                            left: 24px;
                            top: 24px;
                            font-size: 11px;
                            z-index: 1;
                            background-color: var(--cds-surface-2);
                            opacity: 0.7;
                        "
                    >
                        <v-icon>mdi-alert-circle</v-icon>
                        <div class="ml-1">{{ $t('processDefinition.isReadOnlyMode') }}</div>
                    </v-row>
                    <div v-show="isBpmnLoading">
                        <v-skeleton-loader type="image" class="mx-auto process-definition-skeleton-loader"></v-skeleton-loader>
                    </div>
                    <div v-if="isXmlMode" style="height: calc(100% - 50px); margin-top: 50px; overflow: auto; padding: 10px">
                        <XmlViewer v-if="isViewMode" :xml="bpmn" />
                        <XMLEditor v-else :xml="bpmn" @changeBpmn="changeBpmn" />
                    </div>
                    <template v-else>
                        <div v-show="!isBpmnLoading" style="height: 100%">
                            <BpmnuEngine
                                v-if="shouldMountBpmnEngine"
                                ref="bpmnVue"
                                :key="bpmnKey"
                                :bpmn="bpmn"
                                :options="options"
                                :isViewMode="isViewMode"
                                :isPreviewMode="isPreviewMode"
                                :currentActivities="currentActivities"
                                :generateFormTask="generateFormTask"
                                :isPreviewPDFDialog="isPreviewPDFDialog"
                                :isAIGenerated="isAIGenerated"
                                :commentCounts="commentCounts"
                                :showPiFlag="showPiFlag"
                                @closePDFDialog="closePDFDialog"
                                v-on:error="handleError"
                                v-on:shown="handleBpmnShown"
                                v-on:openDefinition="(ele) => openSubProcess(ele)"
                                v-on:loading="handleLoading"
                                v-on:openPanel="(id) => openPanel(id)"
                                v-on:addComment="(id) => openCommentPanelForElement(id)"
                                v-on:addPiFlag="(payload) => openPanelForPiFlag(payload)"
                                v-on:update-xml="(val) => $emit('update-xml', val)"
                                v-on:definition="(def) => (definitions = def)"
                                v-on:add-shape="onAddShape"
                                v-on:done="handleBpmnDone"
                                @changeElement="changeElement"
                                @update:isAIGenerated="updateIsAIGenerated"
                                @multiSelect="onMultiSelect"
                                @selectedElement="onSelectedElement"
                                :onLoadStart="onBpmnLoadStart"
                                :onLoadEnd="onBpmnLoadEnd"
                                @openProcessVariables="openProcessVariables"
                                style="height: 100%"
                            >
                                <!-- Extra controls in BpmnUengine toolbar -->
                                <template #extra-controls>
                                    <!-- 프로세스 변수 추가 버튼 -->
                                    <v-tooltip location="bottom">
                                        <template v-slot:activator="{ props }">
                                            <v-icon
                                                v-bind="props"
                                                @click="openProcessVariables"
                                                style="color: var(--cds-text-secondary); cursor: pointer"
                                                size="small"
                                                class="cp-process-variables"
                                                >mdi-variable</v-icon
                                            >
                                        </template>
                                        <span>{{ $t('processDefinition.processVariables') }}</span>
                                    </v-tooltip>
                                    <!-- PI Flag 표시 토글 버튼 -->
                                    <v-tooltip location="bottom">
                                        <template v-slot:activator="{ props }">
                                            <v-icon
                                                v-bind="props"
                                                @click="showPiFlag = !showPiFlag"
                                                :style="{ color: showPiFlag ? 'hsl(var(--accent-brand))' : 'var(--cds-text-secondary)', cursor: 'pointer'}"
                                                size="small"
                                                class="cp-pi-flag-toggle"
                                                >{{ showPiFlag ? 'mdi-flag' : 'mdi-flag-outline' }}</v-icon
                                            >
                                        </template>
                                        <span>{{
                                            showPiFlag
                                                ? $t('piFlagPanel.hide') || 'PI Flag 숨기기'
                                                : $t('piFlagPanel.show') || 'PI Flag 표시'
                                        }}</span>
                                    </v-tooltip>
                                    <!-- RACI 통합 매트릭스 버튼 -->
                                    <v-tooltip location="bottom">
                                        <template v-slot:activator="{ props }">
                                            <v-icon
                                                v-bind="props"
                                                @click="isViewRaciMatrix = true"
                                                style="color: var(--cds-text-secondary); cursor: pointer"
                                                size="small"
                                                class="cp-raci-matrix"
                                                >mdi-table-account</v-icon
                                            >
                                        </template>
                                        <span>{{ $t('raci.toolbarTooltip') || 'RACI 매트릭스' }}</span>
                                    </v-tooltip>
                                    <!-- 채팅창 열기/닫기 토글 버튼 -->
                                    <v-tooltip v-if="!isMobile" location="bottom">
                                        <template v-slot:activator="{ props }">
                                            <v-icon
                                                v-bind="props"
                                                @click="$globalState.methods.toggleChatHidden()"
                                                style="color: var(--cds-text-secondary); cursor: pointer"
                                                size="small"
                                                >{{
                                                    $globalState.state.isChatHidden ? 'mdi-message-text' : 'mdi-message-text-outline'
                                                }}</v-icon
                                            >
                                        </template>
                                        <span>{{
                                            $globalState.state.isChatHidden
                                                ? $t('processDefinition.showChat')
                                                : $t('processDefinition.hideChat')
                                        }}</span>
                                    </v-tooltip>
                                </template>
                            </BpmnuEngine>
                            <div v-else class="bpmn-empty-canvas"></div>
                        </div>
                        <!-- Task Catalog Section for drag & drop -->
                        <TaskCatalogSection
                            v-if="!isViewMode && mode !== 'uEngine'"
                            :bpmnModeler="$refs.bpmnVue?.bpmnViewer"
                            class="task-catalog-floating-panel"
                        />
                        <!-- Save to Catalog Dialog -->
                        <SaveToCatalogDialog v-model="saveToCatalogDialogOpen" :element="element" @saved="onSavedToCatalog" />

                        <!-- 승인 상태 패널 -->
                        <div v-if="showApprovalPanel" class="approval-state-floating-panel">
                            <ApprovalStatePanel v-if="definitionPath" :procDefId="definitionPath" @stateChanged="onApprovalStateChanged" />
                        </div>

                        <!-- 댓글 패널 -->
                        <div v-if="showCommentPanel" class="comment-floating-panel">
                            <ElementCommentPanel
                                v-if="definitionPath"
                                :procDefId="definitionPath"
                                :selectedElement="selectedElementForComment"
                                @close="showCommentPanel = false"
                                @commentCountChanged="loadCommentCounts"
                                @focusElement="(id) => $refs.bpmnVue && $refs.bpmnVue.focusElement(id)"
                            />
                        </div>

                        <!-- Validation Console Panel (Phase 1-3) -->
                        <ValidationConsolePanel
                            :show="localShowValidationConsole"
                            :items="consoleValidationItems"
                            @close="localShowValidationConsole = false"
                            @focusElement="(id) => $refs.bpmnVue && $refs.bpmnVue.focusElement(id)"
                        />

                        <!-- Multi-Select Panel (Phase 2-7) -->
                        <MultiSelectPanel
                            v-if="multiSelectedElements.length >= 2"
                            :selectedElements="multiSelectedElements"
                            @close="multiSelectedElements = []"
                            @applyBatch="onApplyBatch"
                        />

                        <!-- View Mode Property Panel (inside canvas) -->
                        <Transition name="slide-panel">
                            <div v-if="panel && isViewMode && !isPal" class="view-mode-panel" :style="{ width: viewPanelWidth + 'px' }">
                                <div class="resize-handle" @mousedown="startResize"></div>
                                <v-card elevation="4" class="view-mode-panel-card">
                                    <bpmn-property-panel
                                        ref="bpmnPropertyPanel"
                                        :element="element"
                                        @close="closePanel"
                                        @saveToCatalog="openSaveToCatalog"
                                        :roles="roles"
                                        :process-variables="processVariables"
                                        :key="element.id"
                                        :isViewMode="isViewMode"
                                        v-on:updateElement="(val) => updateElement(val)"
                                        :definition="thisDefinition"
                                        :processDefinitionId="definitionPath"
                                        :processDefinition="processDefinition"
                                        :validationList="validationList"
                                        :isPreviewMode="isPreviewMode"
                                        v-on:change-sequence="onChangeSequence"
                                        v-on:remove-shape="onRemoveShape"
                                        v-on:change-shape="onChangeShape"
                                        @addUengineVariable="addUengineVariable"
                                    ></bpmn-property-panel>
                                </v-card>
                            </div>
                        </Transition>
                    </template>
                </v-card>
            </v-col>
            <div v-if="panel && !isViewMode" style="position: fixed; z-index: 999; right: 0; height: 100%">
                <v-card elevation="1">
                    <bpmn-property-panel
                        ref="bpmnPropertyPanel"
                        :element="element"
                        @close="closePanel"
                        @saveToCatalog="openSaveToCatalog"
                        :roles="roles"
                        :process-variables="processVariables"
                        :key="element.id"
                        :isViewMode="isViewMode"
                        v-on:updateElement="(val) => updateElement(val)"
                        :definition="thisDefinition"
                        :processDefinitionId="definitionPath"
                        :processDefinition="processDefinition"
                        :validationList="validationList"
                        :isPreviewMode="isPreviewMode"
                        v-on:change-sequence="onChangeSequence"
                        v-on:remove-shape="onRemoveShape"
                        v-on:change-shape="onChangeShape"
                        @addUengineVariable="addUengineVariable"
                    ></bpmn-property-panel>
                    <!-- {{ definition }} -->
                </v-card>
            </div>
            <div
                v-else-if="panel && isPal && isViewMode"
                class="pal-view-mode-panel"
                style="
                    position: fixed;
                    z-index: 999;
                    right: 0;
                    top: 123px;
                    width: 40vw;
                    min-width: 360px;
                    max-width: 560px;
                    height: calc(100vh - 123px);
                "
            >
                <v-card elevation="1" class="pal-view-mode-panel-card">
                    <bpmn-property-panel
                        ref="bpmnPropertyPanel"
                        :element="element"
                        @close="closePanel"
                        :roles="roles"
                        :process-variables="processVariables"
                        :key="element.id"
                        :isViewMode="isViewMode"
                        v-on:updateElement="(val) => updateElement(val)"
                        :definition="thisDefinition"
                        :processDefinitionId="definitionPath"
                        :processDefinition="processDefinition"
                        :validationList="validationList"
                        :isPreviewMode="isPreviewMode"
                        v-on:change-sequence="onChangeSequence"
                        v-on:remove-shape="onRemoveShape"
                        v-on:change-shape="onChangeShape"
                        @addUengineVariable="addUengineVariable"
                    ></bpmn-property-panel>
                    <!-- {{ definition }} -->
                </v-card>
            </div>
        </v-row>
        <v-dialog v-model="isViewProcessVariables" max-width="1000">
            <v-card>
                <div class="d-flex">
                    <v-tabs v-model="processVariableTab" bg-color="transparent" height="50" color="primary">
                        <v-tab value="variable">
                            {{ $t('processDefinition.editProcessData') }}
                        </v-tab>
                        <v-tab value="pattern">
                            {{ $t('processDefinition.instanceNamePattern') }}
                        </v-tab>
                    </v-tabs>
                    <v-btn icon variant="plain" class="ml-auto cp-v-close" @click="isViewProcessVariables = false">
                        <v-icon>mdi-close</v-icon>
                    </v-btn>
                </div>

                <v-card-text style="overflow: auto; height: calc(100vh - 150px)">
                    <v-window v-model="processVariableTab">
                        <v-window-item value="variable">
                            <v-data-table
                                :headers="processVariableHeaders"
                                :items="processVariables"
                                item-key="name"
                                items-per-page="10"
                                hide-default-header
                                class="process-variable-tbody"
                                height="200"
                            >
                                <template v-for="header in processVariableHeaders" v-slot:[`header.${header.key}`]="{ column }">
                                    <th class="text-subtitle-1 font-weight-semibold">
                                        {{ $t(header.title) }}
                                    </th>
                                </template>
                                <template v-slot:item="{ item }">
                                    <tr :key="item.name">
                                        <td class="text-subtitle-1">{{ item.name }}</td>
                                        <td class="cp-v-type">{{ item.type }}</td>
                                        <td v-if="item.defaultValue" class="text-subtitle-1">{{ item.defaultValue.formDefId }}</td>
                                        <td v-else class="text-subtitle-1"></td>
                                        <td class="text-subtitle-1">{{ item.description }}</td>
                                        <td class="text-subtitle-1">{{ item.datasource ? item.datasource.type : 'None' }}</td>
                                        <td>{{ item.datasource ? item.datasource.query : 'None' }}</td>
                                        <td>
                                            <div class="d-flex align-center">
                                                <v-tooltip :text="$t('processDefinition.edit')">
                                                    <template v-slot:activator="{ props }">
                                                        <v-btn
                                                            density="compact"
                                                            icon
                                                            flat
                                                            @click="editItem(item)"
                                                            v-bind="props"
                                                            style="margin-right: 5px"
                                                        >
                                                            <PencilIcon stroke-width="1.5" size="20" class="text-primary" />
                                                        </v-btn>
                                                    </template>
                                                </v-tooltip>
                                                <v-tooltip :text="$t('processDefinition.delete')">
                                                    <template v-slot:activator="{ props }">
                                                        <v-btn density="compact" icon flat @click="deleteItem(item)" v-bind="props">
                                                            <TrashIcon stroke-width="1.5" size="20" class="text-error" />
                                                        </v-btn>
                                                    </template>
                                                </v-tooltip>
                                            </div>
                                        </td>
                                    </tr>
                                </template>
                            </v-data-table>
                            <v-row class="ma-0" style="margin: 10px 0px 10px 0px !important">
                                <v-card
                                    @click="addProcessVariables"
                                    elevation="9"
                                    variant="outlined"
                                    style="
                                        padding: 10px;
                                        display: flex;
                                        justify-content: center;
                                        align-items: center;
                                        border-radius: 10px !important;
                                    "
                                >
                                    <div style="display: flex; justify-content: center; align-items: center">
                                        <Icons class="cp-variables-add" :icon="'plus'" />
                                    </div>
                                </v-card>
                            </v-row>
                            <div v-if="processVariablesWindow">
                                <v-card variant="outlined">
                                    <v-card-text class="ma-0 pa-0">
                                        <process-variable
                                            class="cp-v-add"
                                            mode="add"
                                            @add-variables="(val) => addUengineVariable(val)"
                                        ></process-variable>
                                    </v-card-text>
                                </v-card>
                            </div>
                            <div v-if="editDialog">
                                <v-card variant="outlined">
                                    <v-card-text class="ma-0 pa-0">
                                        <process-variable
                                            :key="editComponentKey"
                                            :variable="editedItem"
                                            mode="edit"
                                            @update-variables="(val) => updateVariable(val)"
                                        ></process-variable>
                                    </v-card-text>
                                </v-card>
                            </div>
                        </v-window-item>
                        <v-window-item value="pattern">
                            <InstanceNamePatternForm :pattern="instanceNamePattern" @update="updateInstanceNamePattern" />
                        </v-window-item>
                    </v-window>
                </v-card-text>
            </v-card>
        </v-dialog>
        <RaciMatrixDialog v-model="isViewRaciMatrix" :isViewMode="isViewMode" :processDefinition="processDefinition" />
    </div>
</template>

<script>
import { Icon } from '@iconify/vue';
import { VDataTable } from 'vuetify/components/VDataTable';
// import VueBpmn from './Bpmn-LLM.vue';
import { useBpmnStore } from '@/stores/bpmn';
import BpmnLLM from './BpmnLLM.vue';
import BpmnuEngine from './BpmnUengine.vue';
import ProcessVariable from './designer/bpmnModeling/bpmn/mapper/ProcessVariable.vue';
import BpmnPropertyPanel from './designer/bpmnModeling/bpmn/panel/BpmnPropertyPanel.vue';
// import ProcessExecuteDialog from './apps/definition-map/ProcessExecuteDialog.vue';
import ProcessGPTExecute from '@/components/apps/definition-map/ProcessGPTExecute.vue';
import XmlViewer from 'vue3-xml-viewer';
import XMLEditor from './ui/XMLEditor.vue';

import InstanceNamePatternForm from '@/components/designer/InstanceNamePatternForm.vue';
import RaciMatrixDialog from '@/components/designer/RaciMatrixDialog.vue';
import TaskCatalogSection from '@/components/designer/TaskCatalogSection.vue';
import SaveToCatalogDialog from '@/components/designer/SaveToCatalogDialog.vue';
import BackendFactory from '@/components/api/BackendFactory';
import DryRunProcess from '@/components/apps/definition-map/DryRunProcess.vue';
import TestProcess from '@/components/apps/definition-map/TestProcess.vue';
import ElementCommentPanel from '@/components/ui/ElementCommentPanel.vue';
import ApprovalStatePanel from '@/components/ui/ApprovalStatePanel.vue';
import ValidationConsolePanel from '@/components/ui/ValidationConsolePanel.vue';
import MultiSelectPanel from '@/components/ui/MultiSelectPanel.vue';

const backend = BackendFactory.createBackend();
export default {
    name: 'ProcessDefinition',
    components: {
        BpmnLLM,
        BpmnuEngine,
        BpmnPropertyPanel,
        ProcessVariable,
        Icon,
        VDataTable,
        // ProcessExecuteDialog,
        InstanceNamePatternForm,
        RaciMatrixDialog,
        TaskCatalogSection,
        SaveToCatalogDialog,
        'process-gpt-execute': ProcessGPTExecute,
        XmlViewer,
        XMLEditor,
        DryRunProcess,
        TestProcess,
        ElementCommentPanel,
        ApprovalStatePanel,
        ValidationConsolePanel,
        MultiSelectPanel
    },
    props: {
        processDefinition: Object,
        bpmn: String,
        isViewMode: Boolean,
        definitionChat: Object,
        definitionPath: String,
        isXmlMode: Boolean,
        isAdmin: Boolean,
        generateFormTask: Object,
        isPreviewPDFDialog: Boolean,
        isAIGenerated: Boolean,
        allowDefaultBpmnOnEmpty: {
            type: Boolean,
            default: false
        },
        showValidationConsole: Boolean,
        consoleValidationItems: {
            type: Array,
            default: () => []
        }
    },
    data: (vm) => ({
        localShowValidationConsole: vm.showValidationConsole,
        panel: false,
        panelId: null,
        viewPanelWidth: 360,
        isResizing: false,
        roles: [],
        element: null,
        definitions: null,
        isViewProcessVariables: false,
        isViewRaciMatrix: false,
        processVariableTab: 'variable',
        copyProcessDefinition: null,
        processVariablesWindow: false,
        editDialog: false,
        editedIndex: null,
        editedItem: null,
        lastEditedIndex: 0,
        editComponentKey: 0,
        bpmnModeler: null,
        processVariables: [],
        instanceNamePattern: null,
        executeDialog: false,
        isSimulate: 'false',
        record: false,
        description: '',
        processVariableHeaders: [
            { title: 'processDefinition.name', key: 'name' },
            { title: 'processDefinition.type', key: 'type' },
            { title: 'processDefinition.form', key: 'form' },
            { title: 'processDefinition.description', key: 'description' },
            { title: 'processDefinition.dataSource', key: 'dataSource' },
            { title: 'processDefinition.query', key: 'query' },
            { title: 'processDefinition.actions', key: 'actions' }
        ],
        taskStatus: null,
        isBpmnLoading: false,
        bpmnLoadingTimer: null,

        // preview
        isPreviewMode: false,
        currentStepIndex: 0,
        stepIds: [],
        currentActivities: [],
        validationList: {},
        // definitionPath: null
        options: {},

        bpmnKey: 0,

        // Task Catalog
        saveToCatalogDialogOpen: false,

        // 댓글 패널
        showCommentPanel: false,
        selectedElementForComment: null,
        commentCounts: {},

        // PI Flag 캔버스 표시 토글
        showPiFlag: false,

        // 승인 상태 패널
        showApprovalPanel: false,

        // Multi-select
        multiSelectedElements: []
    }),
    computed: {
        // bpmn store 의 running/completed 활동 id 스냅샷. watch 트리거용.
        runningStoreSnapshot() {
            const store = useBpmnStore();
            const running = Array.isArray(store.runningActivityIds) ? store.runningActivityIds : [];
            const completed = Array.isArray(store.completedActivityIds) ? store.completedActivityIds : [];
            return running.join(',') + '|' + completed.join(',');
        },
        mode() {
            if (window.$mode == 'ProcessGPT') {
                return 'LLM';
            } else {
                return window.$mode;
            }
        },
        isPal() {
            return window.$pal;
        },
        isPalUengine() {
            return !!(window.$pal && window.$mode === 'uEngine');
        },
        thisDefinition() {
            return {
                processVariables: this.processVariables
            };
        },
        executable() {
            if (window.$jms) {
                return false;
            } else if (!this.isViewMode && this.$route.path !== '/definitions/chat') {
                return true;
            } else if (this.isViewMode && this.$route.path.includes('/definitions/') && this.$route.path !== '/definitions/chat') {
                return true;
            } else {
                return false;
            }
        },
        containerStyle() {
            return {
                height: this.isAdmin ? '100%' : 'calc(100% - 50px)'
            };
        },
        isMobile() {
            return window.innerWidth <= 768;
        },
        totalCommentCount() {
            if (!this.commentCounts) {
                return 0;
            } else {
                return Object.values(this.commentCounts).reduce((sum, item) => sum + (item.unresolved || 0), 0);
            }
        },
        hasRenderableBpmn() {
            return typeof this.bpmn === 'string' && this.bpmn.trim().length > 0;
        },
        shouldMountBpmnEngine() {
            // 신규 생성 화면에서는 비어있는 bpmn이어도 기본 다이어그램을 허용한다.
            return this.hasRenderableBpmn || this.allowDefaultBpmnOnEmpty;
        }
    },
    watch: {
        showValidationConsole(newVal) {
            this.localShowValidationConsole = newVal;
        },
        // store 의 활성/완료 활동 id 가 바뀌면 즉시 캔버스에 반영.
        runningStoreSnapshot() {
            this.applyCanvasMarkers();
        },
        isViewMode(newVal, oldVal) {
            this.bpmnKey++;
        },
        processDefinition: {
            deep: true,
            handler(newVal) {
                if (newVal && newVal.data) {
                    this.processVariables = newVal.data;
                    this.$emit('update:processVariables', this.processVariables);
                }
            }
        },
        isSimulate(newVal) {
            console.log(newVal);
        },
        copyProcessDefinition: {
            deep: true,
            handler(newVal) {
                console.log('********* watch  ********');
                this.$emit('updateDefinition', newVal);
            }
        },
        definitions: {
            deep: true,
            handler(newVal) {
                let replacer = function (key, value) {
                    // 만약 값이 객체이고 bpmnElement 속성을 가지고 있다면
                    if (value && typeof value === 'object' && !Array.isArray(value)) {
                        let replacement = { ...value };
                        if (value.bpmnElement) {
                            replacement.bpmnElement = value.bpmnElement.id;
                        }
                        if (value.$parent) {
                            replacement.$parent = value.$parent.id;
                        }
                        if (value.sourceRef) {
                            replacement.sourceRef = value.sourceRef.id;
                        }
                        if (value.targetRef) {
                            replacement.targetRef = value.targetRef.id;
                        }
                        return replacement;
                    }
                    // 다른 경우에는 값을 그대로 반환
                    return value;
                };
                let str = JSON.stringify(newVal, replacer);
                this.$emit('valueToStr', str);
            }
        },
        panel: {
            handler() {
                let me = this;
                me.roles = [];
                const store = useBpmnStore();
                this.bpmnModeler = store.getModeler;

                let def = this.bpmnModeler.getDefinitions();
                const processElement = def.rootElements.filter((element) => element.$type === 'bpmn:Process');
                if (!processElement) {
                    console.error('bpmn:Process element not found');
                    return;
                }

                processElement.forEach((process) => {
                    (process.laneSets || []).forEach((laneSet) => {
                        (laneSet.lanes || []).forEach((lane) => {
                            // 레인의 이름을 배열에 추가합니다.
                            if (lane?.name?.length > 0) me.roles.push(lane.name);
                        });
                    });
                });
            }
        },
        executeDialog() {
            let me = this;
            me.roles = [];
            let def = this.bpmnModeler.getDefinitions();
            const processElement = def.rootElements.filter((element) => element.$type === 'bpmn:Process');
            if (!processElement) {
                console.error('bpmn:Process element not found');
                return;
            }

            processElement.forEach((process) => {
                (process.laneSets || []).forEach((laneSet) => {
                    (laneSet.lanes || []).forEach((lane) => {
                        // 레인의 이름을 배열에 추가합니다.
                        if (lane?.name?.length > 0) me.roles.push(lane.name);
                    });
                });
            });
        }
    },
    created() {
        // const fullPath = this.$route.params.pathMatch.join('/');
        // if (fullPath.startsWith('/')) {
        //     fullPath = fullPath.substring(1);
        // }
        // this.definitionPath = fullPath;
    },
    beforeUnmount() {
        this.clearCanvasMarkers();
    },
    mounted() {
        // Initial Data
        var me = this;
        if (this.processDefinition) {
            this.copyProcessDefinition = this.processDefinition;
        } else {
            this.copyProcessDefinition = {
                megaProcessId: '',
                majorProcessId: '',
                processDefinitionName: '',
                processDefinitionId: this.uuid(),
                events: [],
                gateways: [],
                participants: [],
                description: '',
                data: [],
                roles: [],
                activities: [],
                sequences: []
            };
        }
        const store = useBpmnStore();
        store.setProcessDefinition(this);
        this.bpmnModeler = store.getModeler;

        this.EventBus.on('process-definition-updated', (value) => {
            this.copyProcessDefinition = value;
        });

        // const def = this.bpmnModeler.getDefinitions();
        // console.log(this.definitions)
        // LLM과 uEngine 각각 처리 필요.
        // this.processVariables = this.copyProcessDefinition.data

        // 댓글 개수 로드
        if (this.definitionPath) {
            this.loadCommentCounts();
        }
        this.EventBus.on('autoLayout.complete', () => {
            this.applyAutoLayout();
        });
        // 처음 진입 시 store 에 남은 잔재 정리 + 마커 동기화. (다른 화면에서 옮겨오며 잔존할 수 있음)
        this.clearCanvasMarkers();
    },
    methods: {
        // hli 패턴: bpmn store 의 runningActivityIds/completedActivityIds 를 그대로 캔버스 마커로 반영.
        // 단위 테스트가 store 를 갱신하면 즉시 반영되고, 패널이 닫히거나 다음 실행 전까지 유지된다.
        applyCanvasMarkers() {
            const viewer = this.$refs.bpmnVue && this.$refs.bpmnVue.bpmnViewer;
            if (!viewer) return;
            let canvas;
            let elementRegistry;
            try {
                canvas = viewer.get('canvas');
                elementRegistry = viewer.get('elementRegistry');
            } catch (e) {
                return;
            }
            const store = useBpmnStore();
            const running = new Set((store.runningActivityIds || []).filter(Boolean).map(String));
            const completed = new Set((store.completedActivityIds || []).filter(Boolean).map(String));
            const prevRunning = this._markedRunningIds instanceof Set ? this._markedRunningIds : new Set();
            const prevCompleted = this._markedCompletedIds instanceof Set ? this._markedCompletedIds : new Set();
            const diff = (prev, next, marker) => {
                prev.forEach((id) => {
                    if (!next.has(id) && elementRegistry.get(id)) {
                        try {
                            canvas.removeMarker(id, marker);
                        } catch (e) {}
                    }
                });
                next.forEach((id) => {
                    if (elementRegistry.get(id)) {
                        try {
                            canvas.addMarker(id, marker);
                        } catch (e) {}
                    }
                });
            };
            diff(prevRunning, running, 'running');
            diff(prevCompleted, completed, 'completed');
            this._markedRunningIds = running;
            this._markedCompletedIds = completed;
        },
        clearCanvasMarkers() {
            // beforeUnmount 에서 호출. store 도 비워서 다음 진입 시 깨끗한 상태로 시작.
            const store = useBpmnStore();
            try {
                store.clearRunningActivityIds();
            } catch (e) {}
            try {
                store.clearCompletedActivityIds();
            } catch (e) {}
            this.applyCanvasMarkers();
        },
        // 댓글 관련 메서드
        toggleCommentPanel() {
            this.showCommentPanel = !this.showCommentPanel;
            if (this.showCommentPanel && this.element) {
                // Task 타입인 경우에만 선택된 요소로 설정 (elementRegistry 사용 시 타입/이름이 댓글 패널과 일치)
                let elementType = this.element.$type || '';
                let name = this.element.businessObject?.name || this.element.name || this.element.id;
                if (this.$refs.bpmnVue?.bpmnViewer) {
                    const elementRegistry = this.$refs.bpmnVue.bpmnViewer.get('elementRegistry');
                    const el = elementRegistry.get(this.element.id);
                    if (el) {
                        elementType = el.type || elementType;
                        name = el.businessObject?.name || el.id;
                    }
                }
                if (this.isTaskType(elementType)) {
                    this.selectedElementForComment = {
                        id: this.element.id,
                        type: elementType,
                        name: name
                    };
                } else {
                    this.selectedElementForComment = null;
                }
            }
        },
        // 특정 요소 ID에 대해 코멘트 패널 열기 (context menu에서 호출)
        openCommentPanelForElement(elementId) {
            if (!elementId) return;
            if (!this.$refs.bpmnVue || !this.$refs.bpmnVue.bpmnViewer) return;
            const elementRegistry = this.$refs.bpmnVue.bpmnViewer.get('elementRegistry');
            const el = elementRegistry.get(elementId);
            if (!el) return;
            const elementType = el.type || '';
            this.selectedElementForComment = {
                id: el.id,
                type: elementType,
                name: el.businessObject?.name || el.id
            };
            this.showCommentPanel = true;
        },
        // Task 타입 여부 확인
        isTaskType(type) {
            if (!type) return false;
            return type.includes('Task') || type.includes('Activity');
        },
        async loadCommentCounts() {
            if (!this.definitionPath) return;
            try {
                this.commentCounts = await backend.getElementCommentCounts(this.definitionPath);
            } catch (e) {
                console.error('댓글 개수 로드 실패:', e);
            }
        },
        // Phase 2-7: Multi-select handler
        onMultiSelect(selectedElements) {
            if (selectedElements && selectedElements.length >= 2) {
                this.multiSelectedElements = selectedElements;
                this.panel = false; // Hide individual panel
            } else {
                this.multiSelectedElements = [];
            }
        },
        // BpmnUengine에서 엘리먼트 단일 클릭 선택 시 → ElementCommentPanel의 selected 상태 반영
        onSelectedElement(payload) {
            this.selectedElementForComment = payload;
        },
        onApplyBatch({ elements, changes }) {
            if (!this.$refs.bpmnVue || !this.$refs.bpmnVue.bpmnViewer) return;
            const modeling = this.$refs.bpmnVue.bpmnViewer.get('modeling');
            const moddle = this.$refs.bpmnVue.bpmnViewer.get('moddle');

            elements.forEach((el) => {
                try {
                    const bo = el.businessObject;
                    if (!bo.extensionElements) {
                        bo.extensionElements = moddle.create('bpmn:ExtensionElements', { values: [] });
                    }
                    let propsExt = bo.extensionElements.values.find((v) => v.$type === 'uengine:Properties');
                    let propsObj = {};
                    if (propsExt && propsExt.text) {
                        try {
                            propsObj = JSON.parse(propsExt.text);
                        } catch {}
                    }
                    Object.assign(propsObj, changes);
                    if (!propsExt) {
                        propsExt = moddle.create('uengine:Properties', { text: JSON.stringify(propsObj) });
                        bo.extensionElements.values.push(propsExt);
                    } else {
                        propsExt.text = JSON.stringify(propsObj);
                    }
                } catch (e) {
                    console.warn('[MultiSelectPanel] batch update error:', e);
                }
            });
            this.multiSelectedElements = [];
        },
        onApprovalStateChanged(state) {
            // 승인 상태 변경 시 처리
            console.log('Approval state changed:', state);
        },
        openSaveToCatalog() {
            const type = this.element?.$type || '';
            if (this.element && (type.includes('Task') || type.includes('Activity'))) {
                this.saveToCatalogDialogOpen = true;
            }
        },
        onSavedToCatalog(catalogItem) {
            // Optionally update the BPMN element with catalog reference
            console.log('Saved to catalog:', catalogItem);
        },
        onBpmnLoadStart() {
            this.isBpmnLoading = true;
        },
        onBpmnLoadEnd() {
            this.isBpmnLoading = false;
        },
        applyAutoLayout() {
            // PAL 모드에서도 엑셀→BPMN 로드 후 자동 레이아웃 허용
            const store = useBpmnStore();
            const modeler = store.getModeler;

            if (modeler) {
                try {
                    const paletteProvider = modeler.get('paletteProvider');
                    if (paletteProvider && paletteProvider.applyAutoLayout) {
                        paletteProvider.applyAutoLayout();
                    }
                } catch (error) {
                    console.error('자동 레이아웃 적용 실패:', error);
                }
            }
        },
        changeOrientation() {
            if (window.$pal && window.$mode === 'uEngine') return;
            const store = useBpmnStore();
            const modeler = store.getModeler;

            if (modeler) {
                try {
                    const paletteProvider = modeler.get('paletteProvider');
                    const elementRegistry = modeler.get('elementRegistry');
                    const participant = elementRegistry.filter((element) => element.type === 'bpmn:Participant');

                    participant.forEach((element) => {
                        const horizontal = element.di.isHorizontal;
                        if (horizontal) {
                            paletteProvider.changeParticipantHorizontalToVertical(null, element);
                        } else {
                            paletteProvider.changeParticipantVerticalToHorizontal(null, element);
                        }
                    });
                } catch (error) {
                    console.error('방향 변경 실패:', error);
                }
            }
        },
        updateCurrentStep() {
            this.closePanel();
            this.isPreviewMode = true;
            this.currentActivities = [this.stepIds[this.currentStepIndex]];
            this.openPanel(this.stepIds[this.currentStepIndex]);
        },
        prevStep() {
            if (this.currentStepIndex > 0) {
                this.currentStepIndex--;
            }
            this.updateCurrentStep();
        },
        nextStep() {
            if (this.currentStepIndex < this.stepIds.length - 1) {
                this.currentStepIndex++;
            }
            this.updateCurrentStep();
        },
        setDefinition() {
            let self = this;
            const store = useBpmnStore();
            this.bpmnModeler = store.getModeler;

            if (!this.bpmnModeler) {
                console.warn('[setDefinition] bpmnModeler is null');
                this.$emit('onLoaded');
                return;
            }

            const def = this.bpmnModeler.getDefinitions();
            if (!def) {
                console.warn('[setDefinition] definitions is null');
                this.$emit('onLoaded');
                return;
            }

            let bpmnFactory = this.bpmnModeler.get('bpmnFactory');
            const processElement = def.rootElements.find((element) => element.$type === 'bpmn:Process');
            if (!processElement) {
                console.error('bpmn:Process element not found');
                return;
            }

            // // bpmn2:process 요소 내의 bpmn2:extensionElements 요소를 찾거나 새로 생성합니다.
            let extensionElements = processElement.extensionElements;
            if (!extensionElements) {
                extensionElements = bpmnFactory.create('bpmn:ExtensionElements');
                processElement.extensionElements = extensionElements;
            }

            // // uengine:properties 요소를 찾거나 새로 생성합니다.
            let uengineProperties;
            if (extensionElements.values) {
                uengineProperties = extensionElements.values.find((val) => val.$type === 'uengine:Properties');
            }

            if (!uengineProperties) {
                uengineProperties = bpmnFactory.create('uengine:Properties');
                extensionElements.get('values').push(uengineProperties);
            }

            if (uengineProperties.json) {
                let processJson = JSON.parse(uengineProperties.json);
                self.instanceNamePattern = processJson.instanceNamePattern ? processJson.instanceNamePattern : '';
                self.description = processJson?.shortDescription?.text;
            }

            uengineProperties?.variables?.forEach(function (variable) {
                let obj = {
                    name: variable.$attrs.name,
                    type: variable.$attrs.type
                };
                if (variable.json) {
                    obj = JSON.parse(variable.json);
                }
                (obj.name = variable.$attrs.name), (obj.type = variable.$attrs.type);
                // console.log(obj, variable)
                if (self.processVariables.findIndex((val) => val.name == obj.name && val.type == obj.type) == -1) {
                    self.processVariables.push(obj);
                }

                if (!variable.$parent) {
                    variable.$parent = uengineProperties;
                }
            });
            // if (this.mode == 'uEngine') {
            this.$emit('onLoaded');
            // }
        },

        updateInstanceNamePattern(val) {
            let def = this.bpmnModeler.getDefinitions();
            const processElement = def.rootElements.find((element) => element.$type === 'bpmn:Process');
            if (!processElement) {
                console.error('bpmn:Process element not found');
                return;
            }

            // // bpmn2:process 요소 내의 bpmn2:extensionElements 요소를 찾거나 새로 생성합니다.
            let extensionElements = processElement.extensionElements;
            if (!extensionElements) {
                extensionElements = bpmnFactory.create('bpmn:ExtensionElements');
            }

            // // uengine:properties 요소를 찾거나 새로 생성합니다.
            let uengineProperties;
            if (extensionElements.values) {
                uengineProperties = extensionElements.values.find((val) => val.$type === 'uengine:Properties');
            }

            let processJson = {};
            if (uengineProperties.json) {
                processJson = JSON.parse(uengineProperties.json);
            }

            processJson.instanceNamePattern = val;
            uengineProperties.json = JSON.stringify(processJson);
        },
        async changeElement(xml) {
            let me = this;
            me.$nextTick(async () => {
                const store = useBpmnStore();
                let modeler = store.getModeler;
                let xmlObj = await modeler.saveXML({ format: true, preamble: true });
                me.validationList = await backend.validate(xmlObj.xml);
                this.$emit('changeElement', xmlObj.xml);
            });
        },
        changeBpmn(newVal) {
            this.$emit('changeBpmn', newVal);
        },
        previewProcess() {
            this.stepId = [];
            this.currentStepIndex = 0;

            const activityIds = this.processDefinition.sequences.flatMap((seq) => [seq.source, seq.target]);
            this.stepIds = [...new Set(activityIds)];
            if (this.stepIds.length > 0) {
                this.isPreviewMode = true;
                this.currentActivities = [this.stepIds[this.currentStepIndex]];
                this.openPanel(this.stepIds[0]);
            }
        },
        executeProcess() {
            this.executeDialog = !this.executeDialog;
        },
        startProcess() {
            var me = this;
            me.$try({
                action: async () => {
                    const input = {
                        process_instance_id: 'new',
                        process_definition_id: me.processDefinition.processDefinitionId
                    };
                    const data = await backend.start(input);
                    if (data.instanceId) {
                        const path = `/instancelist/${data.instanceId.replace(/\./g, '_DOT_')}`;
                        me.$router.push({ path, query: { tab: 'todo' } });
                    }
                    me.EventBus.emit('instances-updated');
                },
                successMsg: me.$t('successMsg.processExecutionCompleted')
            });
        },
        addUengineVariable(val) {
            if (val.type == 'Form') {
                let defaultValue = {
                    _type: 'org.uengine.contexts.HtmlFormContext',
                    formDefId: `${val.defaultValue}`,
                    filePath: `${val.defaultValue}.form`
                };
                val.defaultValue = defaultValue;
            }

            // definitions 객체에서 bpmn2:process 요소를 찾습니다.
            const bpmnFactory = this.bpmnModeler.get('bpmnFactory');
            const processElement = this.definitions.rootElements.find((element) => element.$type === 'bpmn:Process');
            if (!processElement) {
                console.error('bpmn:Process element not found');
                return;
            }

            // // bpmn2:process 요소 내의 bpmn2:extensionElements 요소를 찾거나 새로 생성합니다.
            let extensionElements = processElement.extensionElements;
            if (!extensionElements) {
                extensionElements = bpmnFactory.create('bpmn:ExtensionElements');
                processElement.extensionElements = extensionElements;
            }

            // // uengine:properties 요소를 찾거나 새로 생성합니다.
            let uengineProperties;
            if (extensionElements.values) {
                uengineProperties = extensionElements.values.find((val) => val.$type === 'uengine:Properties');
            }

            if (!uengineProperties) {
                uengineProperties = bpmnFactory.create('uengine:Properties');
                extensionElements.get('values').push(uengineProperties);
            }

            // 새로운 uengine:variable 요소를 생성하고 속성을 설정합니다.
            const newVariable = bpmnFactory.create('uengine:Variable', {
                name: val.name,
                type: val.type,
                json: JSON.stringify({ defaultValue: val.defaultValue }) // fix string to json
                // json: JSON.stringify({ defaultValue: JSON.stringify(val.defaultValue) })
            });

            // 생성된 uengine:variable 요소를 uengine:properties 요소에 추가합니다.
            uengineProperties.get('variables').push(newVariable);
            this.processVariables.push(val);

            this.$emit('update:processVariables', this.processVariables);
        },
        openSubProcess(e) {
            this.$emit('openSubProcess', e);
        },
        uuid() {
            function s4() {
                return Math.floor((1 + Math.random()) * 0x10000)
                    .toString(16)
                    .substring(1);
            }

            return s4() + s4() + '-' + s4() + '-' + s4() + '-' + s4() + s4() + s4();
        },
        onAddShape(e) {
            console.log(e);
            let element;
            if (e.type.includes('Task')) {
                element = this.createActivity(e);
                this.copyProcessDefinition.activities.push(element);
            } else if (e.type.includes('Participant')) {
                element = this.createParticipant(e);
                this.copyProcessDefinition.participants.push(element);
            } else if (e.type.includes('Lane')) {
                element = this.createRole(e);
                this.copyProcessDefinition.roles.push(element);
            }
        },
        onChangeShape(e) {
            // console.log(e);
        },
        onChangeSequence(e) {
            // console.log(e);
        },
        onRemoveShape(e) {
            // console.log(e);
        },
        createParticipant(element) {
            let participant = {
                name: element.name,
                endpoint: element.endpoint || null,
                resolutionRule: '',
                pos: {
                    x: element.x,
                    y: element.y,
                    width: element.width,
                    height: element.height
                }
            };
            return participant;
        },
        createRole(element) {
            let role = {
                name: element.name,
                endpoint: element.endpoint || null,
                resolutionRule: '',
                pos: {
                    x: element.x,
                    y: element.y,
                    width: element.width,
                    height: element.height
                }
            };
            return role;
        },
        createActivity(element) {
            let task = this.taskMapping(element.type);
            let activity = {
                name: '',
                id: element.id,
                type: task,
                description: '',
                role: '',
                outputData: [],
                executeDialog: false,
                inputData: [],
                pos: {
                    x: element.x,
                    y: element.y,
                    width: element.width,
                    height: element.height
                }
            };
            return activity;
        },
        editItem(item) {
            this.editedIndex = this.processVariables.indexOf(item);
            this.editedItem = Object.assign({}, item);

            if (this.processVariablesWindow == true) {
                this.processVariablesWindow = false;
            }
            this.editComponentKey ^= 1; // ProcessVariable 컴포넌트 새로고침용 변수

            if (this.lastEditedIndex == this.editedIndex) {
                this.editDialog = !this.editDialog;
            } else {
                this.editDialog = true;
            }
            this.lastEditedIndex = this.editedIndex;
        },
        deleteItem(item) {
            const index = this.processVariables.indexOf(item);
            if (confirm('Are you sure you want to delete this item?')) {
                const processElement = this.definitions.rootElements.find((element) => element.$type === 'bpmn:Process');
                if (!processElement) {
                    console.error('bpmn:Process element not found');
                    return;
                }

                // bpmn2:process 요소 내의 bpmn2:extensionElements 요소를 찾거나 새로 생성합니다.
                let extensionElements = processElement.extensionElements;

                // uengine:properties 요소를 찾거나 새로 생성합니다.
                let uengineProperties;
                if (extensionElements.values) {
                    uengineProperties = extensionElements.values.find((val) => val.$type === 'uengine:Properties');
                }
                console.log(uengineProperties.get('variables').findIndex((val) => val.$attrs.name === item.name));
                if (index !== -1) {
                    uengineProperties.get('variables').splice(index, 1);
                }
                this.processVariables.splice(index, 1);
            }
        },
        findElement(obj, key, id) {
            if (obj.hasOwnProperty(key) && obj[key] === id) {
                return obj;
            }

            for (let prop in obj) {
                if (obj[prop] instanceof Object) {
                    let result = this.findElement(obj[prop], key, id);
                    if (result) {
                        return result;
                    }
                }
            }

            return null;
        },
        updateItemByKey(array, key, id, newItem) {
            const index = array.findIndex((item) => item[key] === id);
            if (index !== -1) {
                array[index] = newItem;
            }
        },
        updateVariable(val) {
            if (val.type == 'Form') {
                let defaultValue = {
                    _type: 'org.uengine.contexts.HtmlFormContext',
                    formDefId: val.defaultValue.id ? val.defaultValue.id : `${val.defaultValue}`,
                    filePath: val.defaultValue.path ? val.defaultValue.path : `${val.defaultValue}.form`
                };

                val.defaultValue = defaultValue;
            }

            this.processVariables[this.editedIndex] = val;

            const processElement = this.definitions.rootElements.find((element) => element.$type === 'bpmn:Process');
            if (!processElement) {
                console.error('bpmn:Process element not found');
                return;
            }

            // bpmn2:process 요소 내의 bpmn2:extensionElements 요소를 찾거나 새로 생성합니다.
            let extensionElements = processElement.extensionElements;

            // uengine:properties 요소를 찾거나 새로 생성합니다.
            let uengineProperties;
            if (extensionElements.values) {
                uengineProperties = extensionElements.values.find((val) => val.$type === 'uengine:Properties');
            }
            uengineProperties.get('variables')[this.editedIndex].$attrs.name = val.name;
            uengineProperties.get('variables')[this.editedIndex].$attrs.type = val.type;
            uengineProperties.get('variables')[this.editedIndex].json = JSON.stringify(val);

            this.editDialog = false;
            this.$emit('update:processVariables', this.processVariables);
        },
        openProcessVariables() {
            this.isViewProcessVariables = !this.isViewProcessVariables;
        },
        addProcessVariables() {
            if (this.editDialog == true) {
                this.editDialog = false;
            }
            this.processVariablesWindow = !this.processVariablesWindow;
        },
        updateElement(element) {
            this.$emit('update');
        },
        // 깃발 아이콘 클릭(단일 id 또는 묶음 id 배열) → 패널 열고 PI Flag 탭으로 진입
        async openPanelForPiFlag(payload) {
            const ids = Array.isArray(payload) ? payload.filter(Boolean) : [payload].filter(Boolean);
            if (ids.length === 0) return;
            const firstId = ids[0];
            // 패널이 만들어질 때(created) 읽을 진입 신호를 먼저 설정한 뒤 패널을 연다.
            useBpmnStore().requestPiFlagFocus(firstId, ids.length > 1 ? ids : []);
            await this.openPanel(firstId);
        },

        async openPanel(id) {
            // 배경 요소 클릭 시 패널을 열지 않음
            if (id && (id.startsWith('Collaboration_') || id.startsWith('Process_'))) {
                // 패널이 열려있는 상태에서 배경 클릭 시 저장 후 패널 닫기
                if (this.panel && this.$refs.bpmnPropertyPanel) {
                    this.$refs.bpmnPropertyPanel.save();
                    return;
                }

                if (this.isViewMode && !this.isPal) {
                    this.$try({
                        action: async () => {
                            // 아무것도 하지 않음
                        },
                        warningMsg: this.$t('processDefinition.isReadOnlyModeWarningMsg')
                    });
                }
                return;
            }

            // 다른 요소 클릭 시 현재 패널이 열려있으면 저장 후 새 패널 열기
            if (this.panel && this.$refs.bpmnPropertyPanel) {
                // 현재 패널 저장
                await this.$refs.bpmnPropertyPanel.save();
                // save() 메서드에서 이미 패널을 닫으므로 잠시 기다린 후 새 패널 열기
                await this.$nextTick();
            }

            this.element = this.findElement(this.definitions, 'id', id);

            if (this.element) {
                const businessObject = {};
                businessObject.businessObject = this.element;
                this.$refs.bpmnVue.extendUEngineProperties(businessObject);
                this.panel = true;

                // 댓글 패널이 열려 있으면 선택 요소와 동기화 (태스크 선택 시 댓글 UI 표시)
                // elementRegistry의 diagram 요소를 사용하면 type/name이 댓글 패널과 일치함
                if (this.showCommentPanel) {
                    let elementType = (this.element.$type || '').toString();
                    let name = this.element.businessObject?.name || this.element.name || this.element.id;
                    if (this.$refs.bpmnVue?.bpmnViewer) {
                        const elementRegistry = this.$refs.bpmnVue.bpmnViewer.get('elementRegistry');
                        const el = elementRegistry.get(id);
                        if (el) {
                            elementType = (el.type || elementType).toString();
                            name = el.businessObject?.name || el.id;
                        }
                    }
                    if (this.isTaskType(elementType)) {
                        this.selectedElementForComment = {
                            id: this.element.id,
                            type: elementType,
                            name: name
                        };
                    } else {
                        this.selectedElementForComment = null;
                    }
                }
            }
        },
        closePanel() {
            let me = this;
            this.element = null;
            this.panel = false;
            this.isPreviewMode = false;
            this.currentActivities = [];
            me.$nextTick(async () => {
                const store = useBpmnStore();
                let modeler = store.getModeler;
                let xmlObj = await modeler.saveXML({ format: true, preamble: true });
                me.validationList = await backend.validate(xmlObj.xml);
                this.$emit('changeElement', xmlObj.xml);
            });
        },
        handleError(err) {
            // BpmnUengine.vue에서 import 실패 시 error 이벤트로 전달되는 에러를 받는다.
            // 여기서 err 미정의로 크래시 나면 로딩이 영원히 끝나지 않을 수 있음.
            console.error('failed to show diagram', err);
            this.onBpmnLoadEnd();
        },
        handleShown() {
            console.log('diagram shown');
        },
        handleBpmnShown() {
            this.onBpmnLoadEnd();
        },
        handleBpmnDone() {
            this.setDefinition();
            this.onBpmnLoadEnd();
        },
        handleLoading() {
            console.log('diagram loading');
        },
        taskMapping(activity) {
            switch (activity) {
                case 'bpmn:ScriptTask':
                    return 'ScriptActivity';
                case 'bpmn:sendTask':
                    return 'EmailActivity';
                default:
                    return 'UserActivity';
            }
        },
        convertElementToJSON(element) {
            console.log(element.name);
            if (element.$type.includes('Task')) {
                // Task Parser
                let taskType = this.taskMapping(element.$type);
                let inputData = {};
                let outputData = {};
                this.copyElement?.extensionElements?.values?.[0]?.$children?.[0]?.$children.forEach(function (data) {
                    console.log(data);
                    if (data.category == 'input') {
                        inputData[data.key] = { mandatory: data.mandatory ? data.mandatory : false };
                        // inputData.push(obj)
                    } else if (data.category == 'output') {
                        outputData[data.key] = { mandatory: data.mandatory ? data.mandatory : false };
                    }
                });
                let resultInputData = Object.keys(inputData).length > 0 ? [inputData] : [];
                let resultOutputData = Object.keys(outputData).length > 0 ? [outputData] : [];
                let checkpoints = [];
                element.extensionElements?.values[0]?.$children[0]?.$children.forEach(function (checkpoint) {
                    checkpoints.push(checkpoint.checkpoint);
                });
                let task = {
                    checkpoints: checkpoints,
                    description: element.extensionElements.values[0].description,
                    id: element.id,
                    inputData: resultInputData,
                    instruction: '',
                    name: element.name,
                    outputData: resultOutputData,
                    role: element.extensionElements.values[0].role,
                    type: taskType
                };
                if (element.extensionElements.values[0].pythonCode) task['pythonCode'] = element.extensionElements.values[0].pythonCode;
                console.log(task);
                this.updateItemByKey(this.copyProcessDefinition.activities, 'id', task.id, task);
            } else if (element.$type.includes('Flow')) {
                // Sequence Parser
                let sequence = {
                    name: element.name,
                    source: element.sourceRef.id,
                    target: element.targetRef.id,
                    condition: element.extensionElements.values[0].$children[0].$children[0].$body
                };
                this.updateItemByKey(this.copyProcessDefinition.sequences, 'source', sequence.source, sequence);
            } else if (element.$type.includes('Lane')) {
                // Role Parser
            }
        },
        closePDFDialog() {
            this.$emit('closePDFDialog');
        },
        updateIsAIGenerated(isAIGenerated) {
            this.$emit('update:isAIGenerated', isAIGenerated);
        },
        startResize(e) {
            this.isResizing = true;
            document.addEventListener('mousemove', this.doResize);
            document.addEventListener('mouseup', this.stopResize);
            e.preventDefault();
        },
        doResize(e) {
            if (!this.isResizing) return;
            const container = this.$el.querySelector('.v-card');
            if (container) {
                const containerRect = container.getBoundingClientRect();
                const newWidth = containerRect.right - e.clientX;
                this.viewPanelWidth = Math.max(280, Math.min(600, newWidth));
            }
        },
        stopResize() {
            this.isResizing = false;
            document.removeEventListener('mousemove', this.doResize);
            document.removeEventListener('mouseup', this.stopResize);
        }
    }
};
</script>

<style scoped>
.processExecute {
    position: absolute;
    right: 80px;
    top: 20px;
    z-index: 1;
}

/* Task Catalog Floating Panel */
.task-catalog-floating-panel {
    position: absolute;
    right: 8px;
    bottom: 40px;
    width: 280px;
    z-index: 10;
    background: var(--cds-surface-2);
    box-shadow: 0 -2px 8px rgba(0, 0, 0, 0.1);
    border-radius: 8px 8px 0 0;
}

/* Comment Floating Panel */
.comment-floating-panel {
    position: absolute;
    right: 12px;
    top: 50px;
    width: 350px;
    max-height: calc(100% - 100px);
    z-index: 99;
    background: var(--cds-surface-2);
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.15);
    border-radius: 8px;
    overflow: hidden;
}

/* Approval State Floating Panel */
.approval-state-floating-panel {
    position: absolute;
    right: 12px;
    top: 50px;
    width: 350px;
    z-index: 98;
    background: var(--cds-surface-2);
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.15);
    border-radius: 8px;
    overflow: hidden;
}

/* Panel이 둘 다 열렸을 때 위치 조정 */
.comment-floating-panel + .approval-state-floating-panel,
.approval-state-floating-panel ~ .comment-floating-panel {
    top: auto;
    bottom: 12px;
}

/* View Mode Panel Styles - Inside Canvas */
.view-mode-panel {
    position: absolute;
    z-index: 100;
    right: 12px;
    top: 12px;
    bottom: 12px;
    display: flex;
}

/* Resize Handle */
.resize-handle {
    width: 6px;
    cursor: ew-resize;
    background: transparent;
    transition: background 0.2s;
    flex-shrink: 0;
    border-radius: 3px;
    margin-right: 2px;
}

.resize-handle:hover {
    background: rgba(0, 0, 0, 0.1);
}

.resize-handle:active {
    background: rgba(0, 0, 0, 0.2);
}

.view-mode-panel-card {
    border-radius: 12px !important;
    overflow: hidden;
    flex: 1;
    height: 100%;
    display: flex;
    flex-direction: column;
}

/* Slide Panel Animation */
.slide-panel-enter-active {
    transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.2s ease;
}

.slide-panel-leave-active {
    transition: transform 0.2s cubic-bezier(0.4, 0, 1, 1), opacity 0.15s ease;
}

.slide-panel-enter-from {
    transform: translateX(20px) scale(0.95);
    opacity: 0;
}

.slide-panel-leave-to {
    transform: translateX(20px) scale(0.95);
    opacity: 0;
}

.slide-panel-enter-to,
.slide-panel-leave-from {
    transform: translateX(0) scale(1);
    opacity: 1;
}

.btn-simulate {
    margin-top: -3px;
}

@media only screen and (max-width: 550px) {
    .btn-simulate {
        order: 4;
    }
    .btn-execute {
        order: 3;
    }
    .btn-variables {
        order: 2;
    }
    .btn-zoom {
        order: 1;
    }
}

/* Task Catalog Floating Panel */
.task-catalog-floating-panel {
    position: absolute;
    right: 8px;
    bottom: 40px;
    width: 280px;
    z-index: 10;
    background: var(--cds-surface-2);
    box-shadow: 0 -2px 8px rgba(0, 0, 0, 0.1);
    border-radius: 8px 8px 0 0;
}

/* View Mode Panel Styles - Inside Canvas */
.view-mode-panel {
    position: absolute;
    z-index: 100;
    right: 12px;
    top: 12px;
    bottom: 12px;
    display: flex;
}

/* Resize Handle */
.resize-handle {
    width: 6px;
    cursor: ew-resize;
    background: transparent;
    transition: background 0.2s;
    flex-shrink: 0;
    border-radius: 3px;
    margin-right: 2px;
}

.resize-handle:hover {
    background: rgba(0, 0, 0, 0.1);
}

.resize-handle:active {
    background: rgba(0, 0, 0, 0.2);
}

.view-mode-panel-card {
    border-radius: 12px !important;
    overflow: hidden;
    flex: 1;
    height: 100%;
    display: flex;
    flex-direction: column;
}

.pal-view-mode-panel {
    display: flex;
    flex-direction: column;
}
.pal-view-mode-panel-card {
    height: 100% !important;
    display: flex !important;
    flex-direction: column !important;
    overflow: hidden !important;
    border-radius: 8px 0 0 8px !important;
}
.pal-view-mode-panel-card #property-panel {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: auto;
}

.bpmn-empty-canvas {
    height: 100%;
    width: 100%;
    background-color: var(--cds-surface-2);
}

/* Slide Panel Animation */
.slide-panel-enter-active {
    transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.2s ease;
}

.slide-panel-leave-active {
    transition: transform 0.2s cubic-bezier(0.4, 0, 1, 1), opacity 0.15s ease;
}

.slide-panel-enter-from {
    transform: translateX(20px) scale(0.95);
    opacity: 0;
}

.slide-panel-leave-to {
    transform: translateX(20px) scale(0.95);
    opacity: 0;
}

.slide-panel-enter-to,
.slide-panel-leave-from {
    transform: translateX(0) scale(1);
    opacity: 1;
}
</style>
