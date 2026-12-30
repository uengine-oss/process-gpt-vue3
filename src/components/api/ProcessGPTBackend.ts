import axios from '@/utils/axios';
import deepagentsApi, { getAgentApiToken } from '@/utils/deepagentsApi';
import { recordUsageEvent } from '@/services/usageAnalytics';
import StorageBaseFactory from '@/utils/StorageBaseFactory';
import { MY_OPEN_WORK_STATUSES, countMyOpenWorkByInstance } from '@/utils/instanceListDisplay';
// 웹과 앱이 같은 규칙으로 기기를 구분한다. 자세한 이유는 그 파일에.
import { deviceId, deviceType } from '@/shared/deviceIdentity/index.js';
// Storage 에서 파일을 꺼내는 지점은 다운로드 이력에 남는다 (docs/security.md 3-3).
import { DOWNLOAD_ACTIONS, recordFileDownload } from '@/shared/downloadAudit';
const storage = StorageBaseFactory.getStorage();

// getFieldValue 의 참조정보 조회를 폼 단위로 합치기 위한 짧은 in-flight 캐시.
// (_fetchDoneWorkitemsForFieldLookup 주석 참고 — 폼 1개를 열 때 필드 수만큼 반복되던 동일 쿼리를 1회로 줄인다.)
const DONE_WORKITEM_LOOKUP_TTL_MS = 2000;
const DONE_WORKITEM_LOOKUP_CACHE = new Map<string, { at: number; promise: Promise<any[]> }>();

/**
 * deepagentsApi 는 Error 가 아니라 **응답 본문**(객체 또는 문자열)으로 reject 한다.
 * 그대로 화면에 쓰면 "[object Object]" 만 남아 사용자도 개발자도 원인을 알 수 없다.
 */
function describeApiError(error: any): string {
    if (!error) return 'unknown error';
    if (typeof error === 'string') return error;
    return error.error || error.detail || error.message || error.response?.data?.error || JSON.stringify(error).slice(0, 300);
}

/**
 * 목록/드롭다운 화면에서 proc_def 를 읽을 때 쓰는 컬럼 목록.
 *
 * proc_def 에는 definition(JSONB)과 bpmn(XML 원문)이 함께 들어 있어 행당 평균 17KB 를 넘는다.
 * 이름만 필요한 목록 화면에서 select * 를 하면 uengine 테넌트 기준 326행에 5.75MB(780ms)가 오가는데,
 * 아래 컬럼만 고르면 34KB(84ms)로 끝난다. (운영 DB 실측)
 *
 * listDefinition 의 후처리(path/name 보정, is_draft 필터)에 필요한 컬럼을 모두 포함한다.
 * 실제 존재하는 컬럼만 나열해야 한다 — 없는 컬럼을 넣으면 PostgREST 가 42703 으로 실패한다.
 */
export const PROC_DEF_LIST_COLUMNS = 'id, name, type, owner, isdeleted, is_draft, tenant_id, prod_version';

/**
 * 결정론적 코드 편집 화면이 읽는 mcp_python_code 컬럼.
 *
 * code/compensation 은 본문이라 크지만 편집 화면이 곧바로 쓰므로 함께 가져온다.
 * parameters 는 코드가 `${이름}` 으로 받는 입력의 정의라, 코드만 고치고 이쪽을 두면 실행이
 * KeyError 로 죽는다 — 함께 편집해야 하므로 같이 읽는다.
 * work_history / output_template 은 생성 단계의 산물이고 화면에서 손대지 않으므로 뺀다.
 * 이 테이블에는 updated_at 이 없다 — 쓰기 payload 에 넣으면 PostgREST 가 PGRST204 로 거절한다.
 */
const MCP_PYTHON_CODE_COLUMNS =
    'id, proc_def_id, activity_id, code, compensation, parameters, deactivated_at, deactivated_reason, created_at';
import type { Backend } from './Backend';
import defaultProcessesData from './defaultProcesses.json';
import { useDefaultSetting } from '@/stores/defaultSetting';
import { runValidation } from '@/utils/bpmnValidationRules';
import { businessRuleToDmnXml, dmnXmlToBusinessRule } from '@/utils/businessRuleDmn';
import { convertXMLToJSON as convertXMLToJSONShared } from '@/utils/bpmnXmlToDefinition';
import { preserveBranchConditions } from '@/utils/branchConditions';
import { applySelectedChanges } from '@/utils/bpmnSelectiveMerge';
import { getTenantId, setCachedJwtTenantId } from '@/utils/tenant';
import { EventBus } from '@/utils/eventBus';
import { getPublicFeedbackDays } from '@/services/tenantCustomizationService';

import { formatDistanceToNowStrict } from 'date-fns';
import { formatRequesterName } from '@/composables/usePrUtils';
import { describeBpmnChanges } from '@/composables/usePrChanges';
import { normalizeFormRowLayout, extractFields } from '@/utils/formHtml';
import { handoverFileName, workspaceRelPath } from '@/utils/handoverFiles';
import * as worktree from '@/utils/artifactWorktree.js';

/** 넘기는 방의 인계 커밋과 받는 방에 넘길 tree(고른 경로만). */
type HandoverSnapshot = {
    originRoomId: string;
    repoId: string;
    baseCommitId: string;
    baseTree: Record<string, any>;
    selectedTree: Record<string, any>;
};
import { processGptAgent } from '@/constants/processGptAgent';

enum ErrorCode {
    TableNotFound = '42P01'
}

/**
 * storage.list()/getObject() 옵션에 현재 테넌트 필터를 주입한다.
 *
 * chats / chat_rooms / proc_def / bpm_proc_inst / todolist 는 shipped migration 에
 * RLS 정책이 없어 테넌트 격리가 전적으로 이 프런트엔드 필터에 달려 있다.
 * 필터가 빠지면 신규 테넌트에서도 다른 테넌트의 채팅·인스턴스·프로세스가 그대로 보인다.
 *
 * 호출부가 이미 tenant_id 를 지정했다면 존중한다(마켓플레이스/관리자 조회 등).
 * 테넌트를 확정할 수 없으면 필터를 붙이지 않는다(로그인 전 화면 등에서 빈 결과를 만들지 않기 위함).
 */
/**
 * 같은 조회가 짧은 시간에 여러 번 나가는 것을 막는다.
 *
 * 운영 테넌트 실측에서 첫 화면 진입 한 번에 `users select=*` 가 9번,
 * 합계 11.3초가 나갔다. 화면 여러 곳이 각자 사용자 목록을 부르는 구조라
 * 호출부를 전부 고치는 대신 여기서 in-flight 요청을 공유하고 짧게 캐시한다.
 */
const _inflight = new Map<string, { at: number; p: Promise<any> }>();
const INFLIGHT_TTL_MS = 3000;

function dedupe<T>(key: string, run: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const hit = _inflight.get(key);
    if (hit && now - hit.at < INFLIGHT_TTL_MS) return hit.p as Promise<T>;

    const p = run().finally(() => {
        // 실패한 요청까지 캐시에 남겨 재시도를 막지 않는다
        setTimeout(() => {
            const cur = _inflight.get(key);
            if (cur && cur.p === p) _inflight.delete(key);
        }, INFLIGHT_TTL_MS);
    });
    _inflight.set(key, { at: now, p });
    return p;
}

/**
 * proc_def 목록에서 가져올 컬럼.
 *
 * 정의 본문(definition·bpmn)만 빼면 되지만 PostgREST 는 "이 컬럼만 빼고" 를 지원하지
 * 않아 가져올 컬럼을 나열해야 한다. 문제는 배포 환경마다 스키마가 다르다는 것이다 —
 * 운영에는 `is_draft` 가 없어서 이 컬럼을 넣으면 쿼리가 42703 으로 통째로 실패한다.
 * (실제로 그렇게 만들었다가 "응답 1KB" 를 성능 개선으로 오독할 뻔했다)
 *
 * 그래서 공통 컬럼만 기본으로 쓰고, 선택 컬럼은 한 번 시도해 보고 없으면 기억한다.
 */
const PROC_DEF_BASE_COLUMNS = 'uuid,id,name,type,isdeleted,tenant_id,owner,prod_version';
const PROC_DEF_OPTIONAL_COLUMNS = ['is_draft', 'agent_id'];
let _procDefOptionalOk: boolean | null = null;

function procDefListColumns(): string {
    if (_procDefOptionalOk === false) return PROC_DEF_BASE_COLUMNS;
    return `${PROC_DEF_BASE_COLUMNS},${PROC_DEF_OPTIONAL_COLUMNS.join(',')}`;
}

/** 없는 컬럼(42703) 때문에 실패한 것이면 선택 컬럼을 빼고 한 번만 재시도한다. */
export async function listProcDefWithFallback(options: any): Promise<any[]> {
    try {
        const rows = await storage.list('proc_def', { ...options, key: procDefListColumns() });
        if (_procDefOptionalOk === null) _procDefOptionalOk = true;
        return rows;
    } catch (e: any) {
        // storage.list 는 원본 PostgREST 오류를 StorageBaseError 의 cause 로 감싼다
        // (내부 throw 를 바깥 catch 가 한 번 더 감싸 깊이가 2가 될 수 있다) —
        // 42703 판별은 cause 체인을 끝까지 봐야 한다.
        let msg = '';
        for (let err: any = e, depth = 0; err && depth < 4; err = err.cause, depth++) {
            msg += ` ${err.message || ''} ${err.code || ''}`;
        }
        if (_procDefOptionalOk !== false && /does not exist|42703/.test(msg)) {
            console.warn('[proc_def] 선택 컬럼이 없는 스키마 — 기본 컬럼으로 재시도합니다:', msg);
            _procDefOptionalOk = false;
            return await storage.list('proc_def', { ...options, key: PROC_DEF_BASE_COLUMNS });
        }
        throw e;
    }
}

function withTenantMatch(options?: any): any {
    const tenantId = getTenantId();
    if (!tenantId) return options ?? {};
    const next = { ...(options || {}) };
    next.match = { ...(next.match || {}) };
    if (next.match.tenant_id === undefined) {
        next.match.tenant_id = tenantId;
    }
    return next;
}

class ProcessGPTBackend implements Backend {
    private hasWarnedMissingElementCommentCountView = false;

    // =========================
    // Business Rule raw-definition mock store (ProcessGPT 모드)
    // - uEngine 서버의 /definition/raw 저장 규약을 흉내내기 위해 localStorage를 사용한다.
    // - key: "business-rules/<id>" (확장자 없이 저장)
    // - value: JSON string
    // =========================
    __brRawStorageKey() {
        return 'processgpt_raw_definition_business_rules_v1';
    }
    __loadBrRawMap(): Record<string, string> {
        try {
            const raw = localStorage.getItem(this.__brRawStorageKey());
            const parsed = raw ? JSON.parse(raw) : {};
            return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
        } catch (e) {
            return {};
        }
    }
    __saveBrRawMap(map: Record<string, string>) {
        try {
            localStorage.setItem(this.__brRawStorageKey(), JSON.stringify(map || {}));
        } catch (e) {
            // ignore
        }
    }

    __testRawStorageKey() {
        return 'processgpt_test_raw_definition_v1';
    }
    __loadTestRawMap(): Record<string, string> {
        try {
            const raw = localStorage.getItem(this.__testRawStorageKey());
            const parsed = raw ? JSON.parse(raw) : {};
            return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
        } catch (e) {
            return {};
        }
    }
    __saveTestRawMap(map: Record<string, string>) {
        try {
            localStorage.setItem(this.__testRawStorageKey(), JSON.stringify(map || {}));
        } catch (e) {
            // ignore
        }
    }

    async deleteTest(_path: string, _tracingTag: string, _index: number): Promise<void> {
        const map = this.__loadTestRawMap();
        const key = String(_path || '').replace(/\.unit$/i, '');
        const raw = map[key];
        if (!raw) return;

        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const entries = Object.entries(parsed || {});
        const target = entries[_index];
        if (target) {
            delete parsed[target[0]];
            map[key] = JSON.stringify(parsed);
            this.__saveTestRawMap(map);
        }
    }

    async deleteRecordTest(path: string, index: number): Promise<void> {
        await this.deleteTest(`${path}/record`, '', index);
    }

    async releaseVersion(releaseName: string): Promise<any> { }

    async testList(_path: string): Promise<any> {
        const map = this.__loadTestRawMap();
        const prefix = String(_path || '').replace(/\/+$/g, '');
        return Object.entries(map)
            .filter(([key]) => key.startsWith(prefix))
            .map(([key, value]) => {
                const name = key.slice(prefix.length).replace(/^\/+/, '').split('/')[0];
                return {
                    name: name || key,
                    path: key,
                    directory: false,
                    definition: value
                };
            });
    }

    async testRecordList(_path: string): Promise<any> {
        return this.testList(`${_path}/record`);
    }

    async findCurrentWorkItemByInstId(_instId: string): Promise<any> {
        console.warn(`[ProcessGPT] findCurrentWorkItemByInstId은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async checkDBConnection() {
        if (await storage.isConnection()) return true;
        return false;
    }

    async listDefinition(path: string, options?: any) {
        try {
            // 목록에는 정의 본문(definition·bpmn)이 필요 없다. 운영 한 행을 재보면
            // bpmn 34KB + definition 10KB 로 두 컬럼이 응답의 99.8% 다.
            // 상세 화면은 getRawDefinition 등으로 따로 본문을 가져온다.
            // (컬럼 목록은 listProcDefWithFallback 이 스키마 차이까지 처리한다)
            // proc_def / form_def 는 (id, tenant_id) 로 유일하다. tenant 필터가 빠지면
            // 다른 테넌트의 프로세스 정의가 그대로 목록에 섞여 나온다.
            options = withTenantMatch(options);
            // 프로세스 정보, 폼 정보를 각각 불러와서 파일명을 포함해서 가공하기 위해서
            if (path == 'form_def') {
                // tenant 필터는 위 withTenantMatch 가 이미 주입했다.
                // (테넌트 미확정일 때 tenant_id: '' 를 강제하면 결과가 통째로 비어버린다.)
                const formDefs = await storage.list('form_def', options);
                formDefs.map((item: any) => {
                    item.path = item.id;
                    item.name = item.name || item.path;
                    item.fieldsJson = item.fields_json || {};
                    item.html = item.html || '';
                    item.procDefId = item.proc_def_id || '';
                    item.activityId = item.activity_id || '';
                });
                return formDefs;
            } else if (path === 'dmn') {
                // dmn 타입인 경우 기본적으로 type="dmn" 필터 추가
                if (!options) {
                    options = { match: { type: 'dmn' } };
                } else if (!options.match) {
                    options.match = { type: 'dmn' };
                } else {
                    options.match.type = 'dmn';
                }
                const procDefs = await listProcDefWithFallback(options);
                return procDefs;
            } else if (path === 'bpmn') {
                if (!options) {
                    options = { match: { type: 'bpmn' } };
                } else if (!options.match) {
                    options.match = { type: 'bpmn' };
                } else {
                    options.match['type'] = 'bpmn';
                }
                const procDefs = await listProcDefWithFallback(options);
                return procDefs;
            } else {
                if (options) {
                    if (!options.match || !options.match['isdeleted']) {
                        options.match = { ...options.match, isdeleted: false };
                    }
                    if (path && !options.like) {
                        // StorageBaseSupabase.list 는 like 를 { key, value } 로 받는다 (문자열이면 컬럼명이 undefined 가 된다)
                        options.like = { key: options.orderBy || 'id', value: `${path}%` };
                    }
                } else {
                    options = {
                        match: {
                            isdeleted: false
                        }
                    };
                }
                const procDefs = await listProcDefWithFallback(options);
                // 임시저장(draft, is_draft=true) 프로세스는 목록에서 제외 (기존 null/false 는 유지).
                const visibleDefs = (procDefs || []).filter((item: any) => item && item.is_draft !== true);
                visibleDefs.map((item: any) => {
                    if (item.type && item.type === 'dmn') {
                        item.path = `${item.id}.dmn`;
                    } else {
                        item.path = `${item.id}.bpmn`;
                    }
                    item.name = item.name || item.id;
                });
                return visibleDefs;
            }
        } catch (e) {
            //@ts-ignore
            throw new Error(e.message);
        }
    }

    /**
     * 임시저장(draft) 프로세스를 completion 의 실행 엔진으로 검증 + LLM 자동개선한다.
     * completion 이 draft proc_def 를 id 로 로드 → 정적/실행 검증 → 매 개선마다 proc_def.definition UPDATE.
     * 반환: { passed, iterations, repaired, remaining_defects, final_definition }
     */
    async validateAndImproveDraft(
        defId: string,
        opts: { processName?: string; forms?: any; maxIters?: number; email?: string; userUid?: string } = {}
    ) {
        const input: any = { process_definition_id: String(defId || '').replace(/\.bpmn$/i, '') };
        if (opts.processName) input.process_name = opts.processName;
        if (opts.forms) input.forms = opts.forms;
        if (opts.maxIters) input.max_iters = opts.maxIters;
        if (opts.email) input.email = opts.email;
        if (opts.userUid) input.user_uid = opts.userUid;
        const response = await axios.post(
            '/validate-and-improve',
            { input },
            {
                headers: { 'Content-Type': 'application/json' },
                timeout: 0
            }
        );
        return response.data;
    }

    /**
     * draft(임시저장) proc_def 행을 삭제한다(방 단위 재생성 시 이전 draft 정리).
     *
     * is_draft=true 인 행만 지운다. 같은 id 로 사용자가 이미 저장한 정의(is_draft=false/null)는
     * 정리 대상이 아니다 — 조건 없이 id 로만 지우면, 저장한 정의를 같은 방에서 고치는 동안
     * 다음 차례의 정리가 그 정의를 지워 「저장」을 다시 누르기 전까지(고치기가 실패하면 영영)
     * 체계도에서 사라진다. is_draft 열이 없는 스키마면 삭제가 실패할 뿐 아무것도 지우지 않는다.
     */
    async deleteDraftProcDef(defId: string) {
        const exact = String(defId || '').replace(/\.bpmn$/i, '');
        if (!exact) return;
        // 저장은 id 를 받은 그대로 쓰고(putRawDefinition) 예전 정리는 소문자로 찾았다 — 둘 다 본다.
        for (const id of Array.from(new Set([exact, exact.toLowerCase()]))) {
            try {
                await storage.delete('proc_def', { match: { id, tenant_id: window.$tenantName, is_draft: true } });
            } catch (e) {
                /* best-effort cleanup */
            }
        }
    }

    /**
     * 이 id 로 사용자가 저장한(목록에 보이는) proc_def 가 있는가 — 행이 있고 is_draft 가 true 가 아니면 저장된 것.
     * 채팅의 임시저장(draft)이 저장된 정의를 덮어쓰지 않게 하는 데 쓴다. 조회가 실패하면 저장된 것으로 본다
     * (덮어쓰지 않는 쪽이 안전하다).
     */
    async isSavedProcDef(defId: string): Promise<boolean> {
        const id = String(defId || '').replace(/\.bpmn$/i, '');
        if (!id) return false;
        try {
            const row: any = await storage.getObject('proc_def', withTenantMatch({ match: { id } }));
            return !!(row && row.id) && row.is_draft !== true;
        } catch (e) {
            return true;
        }
    }

    async listVersionDefinitions(_version: string, _basePath: string) {
        console.warn(`[ProcessGPT] listVersionDefinitions은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async listVersions() {
        console.warn(`[ProcessGPT] listVersions은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async deleteDefinition(defId: string, options: any) {
        try {
            if (defId.includes('.bpmn')) defId = defId.replace('.bpmn', '');

            if (options && options.type === 'form') {
                // form_def 는 (id, tenant_id) 로 유일하다. tenant 필터가 빠지면 같은 id를
                // 쓰는 다른 테넌트의 폼까지 삭제될 수 있다(마켓플레이스로 설치된 프로세스는
                // 여러 테넌트가 동일한 componentId/폼 id를 그대로 공유하기 때문).
                return await storage.delete('form_def', withTenantMatch({ match: { id: defId.replace(/\//g, '#') } }));
            } else {
                const form = await storage.list(
                    'form_def',
                    withTenantMatch({
                        sort: 'desc',
                        match: { proc_def_id: defId }
                    })
                );
                if (form && form.length > 0) {
                    await storage.delete('form_def', withTenantMatch({ match: { proc_def_id: defId } }));
                }

                const arcv = await storage.list(
                    'proc_def_version',
                    withTenantMatch({
                        sort: 'desc',
                        orderBy: 'timeStamp',
                        match: { proc_def_id: defId }
                    })
                );
                if (arcv && arcv.length > 0) {
                    await storage.delete('proc_def_version', withTenantMatch({ match: { proc_def_id: defId } }));
                }

                const isLocked = await storage.getObject(`lock/${defId}`, { key: 'id' });
                if (isLocked) {
                    await storage.delete(`lock/${defId}`, { key: 'id' });
                }

                // todolist / bpm_proc_inst 는 RLS가 없어 테넌트 격리가 전적으로 이 필터에 달려 있다
                // (withTenantMatch 상단 주석 참고). tenant 필터가 빠지면 같은 proc_def_id를 공유하는
                // 다른 테넌트의 진행 중인 업무/인스턴스까지 삭제된다.
                await Promise.all([
                    await storage.delete('todolist', withTenantMatch({ match: { proc_def_id: defId } })),
                    await storage.delete('bpm_proc_inst', withTenantMatch({ match: { proc_def_id: defId } }))
                ]);

                return await storage.delete('proc_def', withTenantMatch({ match: { id: defId } }));

                // var procDef: any = await storage.getObject('proc_def', {
                //     match: {
                //         id: defId,
                //     }
                // });
                // if (procDef) {
                //     procDef.isdeleted = true;
                //     await storage.putObject('proc_def', procDef, { onConflict: 'id,tenant_id' });
                // }
            }
        } catch (e) {
            //@ts-ignore
            throw new Error(e.message);
        }
    }

    async restoreDefinition(defId: string, options: any) {
        try {
            if (defId.includes('.bpmn')) defId = defId.replace('.bpmn', '');

            const procDef: any = await storage.getObject('proc_def', {
                match: {
                    id: defId
                }
            });
            if (procDef) {
                procDef.isdeleted = false;
                return await storage.putObject('proc_def', procDef, { onConflict: 'id,tenant_id' });
            }
        } catch (e) {
            throw new Error(e.message);
        }
    }

    async putRawDefinition(xml: any, defId: string, options: any) {
        try {
            // Business Rule (raw-definition mock)
            if (options && options.type === 'rule') {
                const map = this.__loadBrRawMap();
                const key = String(defId || '');
                const val = typeof xml === 'string' ? xml : JSON.stringify(xml);
                map[key] = val;
                this.__saveBrRawMap(map);
                return;
            }

            if (options && options.type === 'unit') {
                const map = this.__loadTestRawMap();
                const key = String(defId || '').replace(/\.unit$/i, '');
                map[key] = typeof xml === 'string' ? xml : JSON.stringify(xml);
                this.__saveTestRawMap(map);
                return;
            }

            if (options && options.type === 'json') {
                const map = this.__loadTestRawMap();
                const key = String(defId || '').replace(/\.json$/i, '');
                map[key] = typeof xml === 'string' ? xml : JSON.stringify(xml);
                this.__saveTestRawMap(map);
                return;
            }

            // 폼 정보를 저장하기 위해서
            if (options && options.type === 'form') {
                // AI가 row-layout 없이 div.row만 내보낸 경우를 대비해 저장 전 무조건 감싼다.
                xml = this.normalizeFormRowLayout(xml);
                const fieldsJson = this.extractFields(xml);
                if (!fieldsJson) {
                    throw new Error('An error occurred while analyzing the form fields.');
                }

                if (defId === 'defaultform') {
                    const existingDefaultForm: any = await storage.getObject('form_def', {
                        match: {
                            id: defId,
                            tenant_id: window.$tenantName
                        }
                    });

                    await storage.putObject('form_def', {
                        uuid: existingDefaultForm?.uuid,
                        id: defId,
                        html: xml,
                        proc_def_id: 'proc_defaultform', // Not Null 조건 호환성 유지
                        activity_id: 'activity_defaultform', // Not Null 조건 호환성 유지
                        fields_json: fieldsJson,
                        tenant_id: window.$tenantName
                    });
                    return;
                }

                // 먼저 proc_def_id, activity_id로 조회
                let formDef: any = await storage.getObject('form_def', {
                    match: {
                        proc_def_id: options.proc_def_id,
                        activity_id: options.activity_id,
                        tenant_id: window.$tenantName
                    }
                });

                let putObj: any = {};
                let formId = defId.replace(/\//g, '#');
                if (!formId || formId == 'defaultform' || formId == '') {
                    formId = `${options.proc_def_id}_${options.activity_id?.toLowerCase()}_form`;
                }

                // formDef가 없으면 id로 한번 더 조회 (unique constraint: id, tenant_id)
                if (!formDef) {
                    formDef = await storage.getObject('form_def', {
                        match: {
                            id: formId,
                            tenant_id: window.$tenantName
                        }
                    });
                }

                if (formDef) {
                    putObj = {
                        uuid: formDef.uuid,
                        id: formDef.id || formId,
                        html: xml,
                        proc_def_id: formDef.proc_def_id || options.proc_def_id,
                        activity_id: formDef.activity_id || options.activity_id,
                        fields_json: fieldsJson,
                        tenant_id: formDef.tenant_id
                    };
                } else {
                    putObj = {
                        id: formId,
                        html: xml,
                        proc_def_id: options.proc_def_id,
                        activity_id: options.activity_id,
                        fields_json: fieldsJson,
                        tenant_id: window.$tenantName
                    };
                }
                await storage.putObject('form_def', putObj);
                return;
            }

            let procDef: any = await storage.getObject(
                'proc_def',
                withTenantMatch({
                    match: {
                        id: defId
                    }
                })
            );
            const isNewProcDef = !procDef;

            if (procDef) {
                procDef.bpmn = xml;
                // name이 유효한 경우에만 업데이트 (null로 덮어쓰기 방지)
                if (options.name) procDef.name = options.name;
                if (options.owner) procDef.owner = options.owner;
                if (Object.prototype.hasOwnProperty.call(options, 'agent_id')) procDef.agent_id = options.agent_id;
                if (options.type) procDef.type = options.type;
                // 기존 정의도 함께 갱신되어야 activity.tool 변경이 proc_def.definition에 반영됨
                if (Object.prototype.hasOwnProperty.call(options, 'definition')) {
                    procDef.definition = options.definition;
                }
                // 임시저장(draft) 플래그 — true 면 프로세스 목록/맵에서 숨기고, 최종 저장 시 false 로 승격.
                if (Object.prototype.hasOwnProperty.call(options, 'is_draft')) {
                    procDef.is_draft = !!options.is_draft;
                }
            } else {
                // 신규 프로세스: 초기 bpmn/definition 포함하여 생성
                const currentOwner = options.owner || localStorage.getItem('uid') || null;
                procDef = {
                    id: defId,
                    name: options.name,
                    bpmn: xml,
                    definition: options.definition || null,
                    owner: currentOwner,
                    type: options.type || 'bpmn'
                };
                // agent_id 컬럼이 없는 스키마(PAL)도 있어서, 값이 있을 때만 payload 에 포함한다
                // (없으면 컬럼 기본값 null 과 동일 — PGRST204 회피).
                if (options.agent_id) procDef.agent_id = options.agent_id;
                if (Object.prototype.hasOwnProperty.call(options, 'is_draft')) {
                    procDef.is_draft = !!options.is_draft;
                }
            }
            await storage.putObject('proc_def', procDef, { onConflict: 'id,tenant_id' });

            void recordUsageEvent(isNewProcDef ? 'model_create' : 'model_edit', {
                procDefId: defId,
                metadata: {
                    source: 'ProcessGPTBackend.putRawDefinition',
                    name: options?.name || procDef?.name || defId,
                    version: options?.version || null,
                    versionTag: options?.version_tag || null
                }
            });

            if (options.version) {
                let saveVersion = options.version;
                let saveArcvId = options.arcv_id || `${defId}_${saveVersion}`;
                let existingUuid: string | null = null;

                // 동일 arcv_id가 이미 존재하는지 확인
                try {
                    const existingVersion = await storage.getObject('proc_def_version', {
                        match: { arcv_id: saveArcvId }
                    });
                    if (existingVersion) {
                        if (existingVersion.version_tag === 'published') {
                            // published 버전은 불변 보호 - minor 자동 증가
                            const parts = String(saveVersion).split('.');
                            const major = parseInt(parts[0]) || 0;
                            const minor = (parseInt(parts[1]) || 0) + 1;
                            saveVersion = `${major}.${minor}`;
                            saveArcvId = `${defId}_${saveVersion}`;
                            // 증가된 버전도 이미 존재하면 uuid 보존
                            try {
                                const bumpedVersion = await storage.getObject('proc_def_version', {
                                    match: { arcv_id: saveArcvId }
                                });
                                if (bumpedVersion && bumpedVersion.version_tag !== 'published') {
                                    existingUuid = bumpedVersion.uuid;
                                }
                            } catch (e) {
                                /* ignore */
                            }
                        } else {
                            // 기존 행 업데이트를 위해 uuid 보존 (PK가 uuid이므로 upsert에 필요)
                            existingUuid = existingVersion.uuid;
                        }
                    }
                } catch (e) {
                    // 기존 버전 조회 실패 시 그대로 진행
                }

                const procDefVersion: any = {
                    arcv_id: saveArcvId,
                    proc_def_id: defId,
                    version: saveVersion,
                    version_tag: options.version_tag,
                    timeStamp: new Date().toISOString(),
                    snapshot: xml,
                    definition: options.definition ?? procDef.definition,
                    diff: options.diff,
                    message: options.message
                };
                // 승인 전 버전(제안) — 엔진은 초안 버전으로 새 인스턴스를 시작하지 않는다
                if (Object.prototype.hasOwnProperty.call(options, 'version_is_draft')) {
                    procDefVersion.is_draft = !!options.version_is_draft;
                }
                // 컴포넌트 업데이트(import update 모드) 시 이전 설치 버전을 부모로 연결.
                if (options.parent_version) {
                    procDefVersion.parent_version = options.parent_version;
                }
                // 기존 행이 있으면 uuid를 포함하여 UPDATE로 동작하게 함
                if (existingUuid) {
                    procDefVersion.uuid = existingUuid;
                }
                await storage.putObject('proc_def_version', procDefVersion);
            }

            const isLocked = await storage.getObject(`lock/${defId}`, { key: 'id' });
            if (isLocked) {
                await storage.delete(`lock/${defId}`, { key: 'id' });
            }

            const content = `${options.name}: ${JSON.stringify(options.definition)}`;
            this.updateVectorStore(content, 'process_definition');
        } catch (e) {
            throw new Error('error when to save definition: ' + (e instanceof Error ? e.message : ''));
        }
    }

    async getRawDefinition(defId: string, options: any) {
        try {
            if (!defId) return;

            // Business Rule (raw-definition mock)
            if (options && options.type === 'rule') {
                const map = this.__loadBrRawMap();
                const key = String(defId || '');
                return map[key] ?? null;
            }

            if (options && options.type === 'unit') {
                const map = this.__loadTestRawMap();
                const key = String(defId || '').replace(/\.unit$/i, '');
                return map[key] ?? null;
            }

            if (options && options.type === 'json') {
                const map = this.__loadTestRawMap();
                const key = String(defId || '').replace(/\.json$/i, '');
                return map[key] ?? null;
            }

            if (options) {
                // 폼 정보를 불러오기 위해서
                if (options.type === 'form') {
                    if (defId.includes('/')) defId = defId.replace(/\//g, '#');
                    if (!options.match) {
                        options.match = {
                            id: defId,
                            tenant_id: window.$tenantName
                        };
                    } else {
                        options.match.tenant_id = window.$tenantName;
                    }
                    const data = await storage.getString(`form_def`, {
                        match: options.match,
                        column: 'html'
                    });
                    if (!data) {
                        return null;
                    }
                    return data;
                } else if (options.type === 'bpmn') {
                    if (defId.includes('/')) defId = defId.replace(/\//g, '_');
                    let data: any = null;

                    // 버전이 명시된 경우: proc_def_version에서 해당 버전 스냅샷 조회
                    if (options.version) {
                        const match: any = {
                            proc_def_id: defId,
                            version: options.version
                        };
                        if (options.version_tag) {
                            match.version_tag = options.version_tag;
                        }
                        try {
                            const versionRow = await storage.getObject('proc_def_version', { match });
                            if (versionRow && (versionRow as any).snapshot) {
                                data = (versionRow as any).snapshot;
                            }
                        } catch (e) {
                            data = null;
                        }
                    }

                    // 버전 스냅샷이 없으면 최신 proc_def_version에서 조회
                    if (!data) {
                        try {
                            const supabase = window.$supabase;
                            if (supabase) {
                                const { data: latestVersion } = await supabase
                                    .from('proc_def_version')
                                    .select('snapshot')
                                    .eq('proc_def_id', defId)
                                    .eq('tenant_id', window.$tenantName)
                                    .order('timeStamp', { ascending: false })
                                    .limit(1)
                                    .maybeSingle();
                                if (latestVersion?.snapshot) {
                                    data = latestVersion.snapshot;
                                }
                            }
                        } catch (e) {
                            // 최신 버전 조회 실패 시 proc_def.bpmn으로 폴백
                        }
                    }
                    // 최종 폴백: proc_def.bpmn (버전이 하나도 없는 경우)
                    if (!data) {
                        data = await storage.getString(`proc_def`, { column: 'bpmn', match: { id: defId } });
                    }
                    return data;
                } else if (options.type === 'dmn') {
                    if (defId.includes('/')) defId = defId.replace(/\//g, '_');
                    const data = await storage.getString(`proc_def`, { column: 'bpmn', match: { id: defId } });
                    return data;
                }
            } else {
                if (defId.includes('/')) defId = defId.replace(/\//g, '_');
                const data = await storage.getObject(`proc_def/${defId}`, { key: 'id' });
                return data;
            }
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    uuid() {
        function s4() {
            return Math.floor((1 + Math.random()) * 0x10000)
                .toString(16)
                .substring(1);
        }

        return s4() + s4() + '-' + s4() + '-' + s4() + '-' + s4() + '-' + s4() + s4() + s4();
    }
    /**
        process instance 실행 -> Completed (task)
        
    */
    async start(input: any) {
        try {
            const me = this;
            if (window.$jms) return;

            let defId = input.process_definition_id || input.processDefinitionId;
            if (!defId && input.process_instance_id && input.process_instance_id != '') {
                defId = input.process_instance_id.split('.')[0];
            }

            if (!input.answer) {
                input.answer = '';
            }
            // 'new' 는 "새 인스턴스" 표시다(uEngine 백엔드 관례). 그대로 넘기면 엔진이 'new' 를 실제 id 로 저장한다.
            if (!input.process_instance_id || input.process_instance_id === 'new') {
                input.process_instance_id = `${defId}.${me.uuid()}`;
            } else {
                input['chat_room_id'] = input.process_instance_id;
            }
            if (!input.role_mappings) {
                input.role_mappings = [];
            }
            input['process_definition_id'] = defId.toLowerCase();
            if (!input.chat_room_id) {
                input['chat_room_id'] = `${input.process_definition_id}.${me.uuid()}`;
            }

            if (input.projectId) {
                input['project_id'] = input.projectId;
            }

            // form_values에서 체크포인트 정보를 추출하여 각 폼 객체 내부에 checkpoints 배열로 추가
            if (input.form_values && typeof input.form_values === 'object') {
                const checkedCheckpoints: string[] = [];

                // 먼저 체크된 체크포인트 이름을 수집
                Object.keys(input.form_values).forEach((key) => {
                    // _check로 끝나는 키는 체크포인트 정보로 간주
                    if (key.endsWith('_check') && typeof input.form_values[key] === 'boolean' && input.form_values[key] === true) {
                        // _check를 제거하여 원래 체크포인트 이름 복원
                        const checkpointName = key.replace(/_check$/, '');
                        checkedCheckpoints.push(checkpointName);
                    }
                });

                // 수집한 체크포인트 정보를 각 폼 객체 내부에 checkpoints 배열로 추가
                if (checkedCheckpoints.length > 0) {
                    Object.keys(input.form_values).forEach((key) => {
                        // _check로 끝나지 않는 키는 폼 객체로 간주
                        if (!key.endsWith('_check') && typeof input.form_values[key] === 'object' && input.form_values[key] !== null) {
                            // checkpoints 배열을 폼 객체 내부에 추가
                            input.form_values[key].checkpoints = checkedCheckpoints;
                        }
                    });

                    // 체크포인트 정보를 form_values 최상위 레벨에서 제거
                    Object.keys(input.form_values).forEach((key) => {
                        if (key.endsWith('_check')) {
                            delete input.form_values[key];
                        }
                    });
                }
            }

            return await me.executeInstance(input);
        } catch (error) {
            //@ts-ignore
            return error;
        }
    }

    async executeInstance(input: any) {
        try {
            const email = localStorage.getItem('email');
            input.email = email;
            input['tenant_id'] = window.$tenantName;

            let url = `/completion/complete`;
            if (input.answer && input.answer.image != null) {
                url = `/completion/vision-complete`;
            }

            const request = { input };
            const response = await axios.post(url, request, {
                headers: {
                    'Content-Type': 'application/json'
                }
            });

            if (response && response.data) {
                return response.data;
            } else {
                return null;
            }
        } catch (error: any) {
            return { error: error.message || error };
        }
    }

    async generateSemanticName(kind: 'chat' | 'instance', source: any, processName = ''): Promise<string | null> {
        try {
            const response = await axios.post(
                '/completion/generate-name',
                { kind, source, process_name: processName },
                { headers: { 'Content-Type': 'application/json' } }
            );
            const name = String(response?.data?.name || '').trim();
            return name ? name.substring(0, 50) : null;
        } catch (error) {
            return null;
        }
    }

    async getOrganization(path: string, options: any) {
        try {
            const organization = await storage.getObject(path, options);
            return organization;
        } catch (error) {
            return null;
        }
    }

    /**
     * 실행용 프로세스 정의 조회
     * - 1순위: proc_def_version 중 version_tag = 'major' 이면서 가장 높은 version
     * - 2순위: 해당 레코드가 없으면 proc_def에서 현재 정의 사용
     * - todolist / bpm_proc_inst 등에 버전 정보를 전달하기 위해 version, version_tag 도 함께 반환
     */
    async getExecutionDefinition(defId: string): Promise<{ definition: any; bpmn: string; version?: string; version_tag?: string } | null> {
        try {
            if (!defId) return null;

            defId = defId.toLowerCase();
            const compareVersion = (a?: string, b?: string) => {
                const pa = String(a || '0')
                    .split('.')
                    .map((v) => parseInt(v, 10) || 0);
                const pb = String(b || '0')
                    .split('.')
                    .map((v) => parseInt(v, 10) || 0);
                const len = Math.max(pa.length, pb.length);
                for (let i = 0; i < len; i += 1) {
                    const av = pa[i] ?? 0;
                    const bv = pb[i] ?? 0;
                    if (av !== bv) return av > bv ? 1 : -1;
                }
                return 0;
            };

            const procDef = await storage.getObject('proc_def', {
                match: { id: defId }
            });
            if (!procDef) return null;

            const prodVersion = (procDef as any).prod_version || (procDef as any).prodVersion;
            if (prodVersion) {
                try {
                    const prodRow = await storage.getObject('proc_def_version', {
                        match: {
                            proc_def_id: defId,
                            version: String(prodVersion)
                        }
                    });
                    if (prodRow && (prodRow as any).snapshot) {
                        return {
                            definition: (prodRow as any).definition,
                            bpmn: (prodRow as any).snapshot,
                            version: (prodRow as any).version,
                            version_tag: (prodRow as any).version_tag || 'major'
                        };
                    }
                } catch (e) {
                    // ignore and fallback
                }
            }

            // 1) major 버전 중 가장 최신 버전 검색
            let majorVersions: any[] = [];
            try {
                majorVersions = await storage.list('proc_def_version', {
                    match: {
                        proc_def_id: defId,
                        version_tag: 'major'
                    }
                });
            } catch (e) {
                majorVersions = [];
            }

            if (majorVersions && majorVersions.length > 0) {
                majorVersions.sort((a: any, b: any) => {
                    return compareVersion(b.version, a.version);
                });

                const latest = majorVersions[0];
                return {
                    definition: latest.definition,
                    bpmn: latest.snapshot,
                    version: latest.version,
                    version_tag: latest.version_tag
                };
            }

            // 2) major 버전이 없으면 minor 버전 중 가장 최신 버전 검색
            let minorVersions: any[] = [];
            try {
                minorVersions = await storage.list('proc_def_version', {
                    match: {
                        proc_def_id: defId,
                        version_tag: 'minor'
                    }
                });
            } catch (e) {
                minorVersions = [];
            }

            if (minorVersions && minorVersions.length > 0) {
                minorVersions.sort((a: any, b: any) => {
                    return compareVersion(b.version, a.version);
                });

                const latest = minorVersions[0];
                return {
                    definition: latest.definition,
                    bpmn: latest.snapshot,
                    version: latest.version,
                    version_tag: latest.version_tag
                };
            }

            // 3) 버전이 하나도 없으면 proc_def의 현재 정의 사용
            return {
                definition: procDef.definition,
                bpmn: procDef.bpmn
            };
        } catch (error) {
            return null;
        }
    }

    /**
     * 시뮬레이션용 프로세스 정의 조회
     * - 항상 proc_def의 현재 정의를 사용
     */
    async getSimulationDefinition(defId: string): Promise<{ definition: any; bpmn: string } | null> {
        try {
            if (!defId) return null;
            defId = defId.toLowerCase();

            const procDef = await storage.getObject('proc_def', {
                match: { id: defId }
            });

            if (!procDef) return null;

            return {
                definition: procDef.definition,
                bpmn: procDef.bpmn
            };
        } catch (error) {
            return null;
        }
    }

    async getInstance(instanceId: string) {
        try {
            const options = {
                match: {
                    proc_inst_id: instanceId
                }
            };
            const instance = await storage.getObject('bpm_proc_inst', options);
            // const instance = await storage.getObject('instance', { match: { 'instance_id': instanceId } });
            // if (instance) {
            //     instance.defId = instance.proc_def_id;
            //     instance.instanceId = instanceId;
            //     instance.name = instance.proc_inst_name;
            //     instance.defVer = instance.proc_def_version;
            // }
            return this.returnInstanceObject(instance);
            // return  {
            //     instId: instance.proc_inst_id,
            //     defId: instance.proc_def_id,
            //     name: instance.proc_inst_name,
            //     projectId: instance.project_id,
            //     currentActivityIds: instance.current_activity_ids,
            //     participants: instance.participants,
            //     roleBindings: instance.role_bindings,
            //     variables_data: instance.variables_data,
            //     status: instance.status,
            //     tenantId: instance.tenant_id,
            //     startDate: instance.start_date,
            //     endDate: instance.end_date,
            //     dueDate: instance.due_date,
            // };
        } catch (e) {
            //@ts-ignore
            throw new Error(e.message);
        }
    }

    async getAllInstanceList(page: any, size: any) {
        try {
            // page/size 를 받아 놓고 무시해서 인스턴스 전량을 끌어오고 있었다.
            // (운영 첫 화면에서 bpm_proc_inst 무제한 조회가 5.4초)
            // 인자가 오면 range 로 서버에서 자르고, 없으면 안전한 상한을 둔다.
            const listOptions: any = withTenantMatch({ orderBy: 'start_date', sort: 'desc' });
            const sizeNum = Number(size);
            if (Number.isFinite(sizeNum) && sizeNum > 0) {
                const pageNum = Math.max(0, Number(page) || 0);
                const from = pageNum * sizeNum;
                listOptions.range = { from, to: from + sizeNum - 1 };
            } else {
                listOptions.size = 200;
            }
            const list = await storage.list('bpm_proc_inst', listOptions);
            return list.map((item: any) => {
                return this.returnInstanceObject(item);
                // return {
                //     instId: item.proc_inst_id,
                //     defId: item.proc_def_id,
                //     name: item.proc_inst_name,
                //     projectId: item.project_id,
                //     currentActivityIds: item.current_activity_ids,
                //     participants: item.participants,
                //     roleBindings: item.role_bindings,
                //     variables_data: item.variables_data,
                //     status: item.status,
                //     tenantId: item.tenant_id,
                //     startDate: item.start_date,
                //     endDate: item.end_date,
                //     dueDate: item.due_date,
                // }
            });
        } catch (e) {
            //@ts-ignore
            throw new Error(e.message);
        }
    }

    async getTodoListByInstances(instanceIds: string[]) {
        try {
            if (!instanceIds || instanceIds.length === 0) {
                return {};
            }

            // todolist 조회
            const { data: todos, error } = await window.$supabase
                .from('todolist')
                .select(
                    'proc_inst_id, proc_def_id, activity_id, activity_name, start_date, end_date, status, output, description, user_id, updated_at'
                )
                .in('proc_inst_id', instanceIds)
                .order('start_date', { ascending: true });

            if (error) {
                console.error('Error fetching todolist:', error);
                return {};
            }

            // 프로세스 정의별로 그룹화하고 중복 제거
            const result: any = {};

            todos.forEach((todo: any) => {
                const defId = todo.proc_def_id;
                const instId = todo.proc_inst_id;

                // 프로세스 정의 레벨
                if (!result[defId]) {
                    result[defId] = {
                        processDefinitionId: defId,
                        instances: {}
                    };
                }

                // 인스턴스 레벨
                if (!result[defId].instances[instId]) {
                    result[defId].instances[instId] = {
                        instanceId: instId,
                        activities: []
                    };
                }

                // 액티비티 추가
                result[defId].instances[instId].activities.push({
                    activityId: todo.activity_id,
                    activityName: todo.activity_name,
                    startDate: todo.start_date,
                    endDate: todo.end_date,
                    status: todo.status,
                    output: todo.output,
                    description: todo.description,
                    userId: todo.user_id,
                    updatedAt: todo.updated_at
                });
            });

            return result;
        } catch (e) {
            console.error('Error in getTodoListByInstances:', e);
            return {};
        }
    }

    async getInstanceByProjectId(projectId: number) {
        try {
            const list = await storage.list('bpm_proc_inst', withTenantMatch({ match: { project_id: projectId } }));

            return list.map((item: any) => {
                return this.returnInstanceObject(item);
                // return {
                //     instId: item.proc_inst_id,
                //     defId: item.proc_def_id,
                //     name: item.proc_inst_name,
                //     projectId: item.project_id,
                //     currentActivityIds: item.current_activity_ids,
                //     participants: item.participants,
                //     roleBindings: item.role_bindings,
                //     variables_data: item.variables_data,
                //     status: item.status,
                //     tenantId: item.tenant_id,
                //     startDate: item.start_date,
                //     endDate: item.end_date,
                //     dueDate: item.due_date,
                // }
            });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getWorkItem(taskId: string) {
        try {
            if (!taskId) return;

            const workitem = await storage.getObject(`todolist/${taskId}`, { key: 'id' });
            let definition: any = null;
            let instance: any = null;

            if (!workitem) {
                return;
            } else if (workitem.proc_def_id) {
                definition = await this.getRawDefinition(workitem.proc_def_id, null);
                if (workitem.proc_inst_id) {
                    instance = await this.getInstance(workitem.proc_inst_id);
                }
            }

            let parameters: any[] = [];
            const outParameterContext: any = {
                variable: {
                    name: ''
                }
            };
            let activityInfo: any = null;

            if (definition && definition.definition) {
                activityInfo = definition.definition.activities.find((activity: any) => activity.id === workitem.activity_id);
                if (!activityInfo) {
                    // activity_id가 (ad-hoc) 서브프로세스를 가리키는 경우도 폼 조회 대상에 포함
                    activityInfo = this.findSubProcessById(definition.definition, workitem.activity_id);
                }
                if (activityInfo && activityInfo.properties) {
                    const properties = JSON.parse(activityInfo.properties);
                    if (properties.parameters && instance) {
                        parameters = properties.parameters;
                        parameters.forEach((item: any) => {
                            item.variable.defaultValue = instance[item.variable.name.toLowerCase().replace(/ /g, '_')] || '';
                        });
                    }
                    if (activityInfo.tool && activityInfo.tool.includes('formHandler:')) {
                        outParameterContext.variable.name = activityInfo.tool.replace('formHandler:', '');
                    }
                }
            }
            const parameterValues: any = {};
            if (parameters.length > 0) {
                parameters.forEach((item) => {
                    parameterValues[item.argument.text] = item.variable.defaultValue;
                });
            }

            let currentActivities = [];
            if (instance && instance.currentActivityIds) {
                currentActivities = instance.currentActivityIds;
            } else if (activityInfo && activityInfo.id && !workitem.adhoc) {
                currentActivities = [activityInfo.id];
            }

            const newWorkItem = {
                worklist: {
                    defId: workitem.proc_def_id || '',
                    endpoint: workitem.user_id,
                    instId: workitem.proc_inst_id,
                    rootInstId: null,
                    taskId: workitem.id,
                    startDate: workitem.start_date,
                    endDate: workitem.end_date,
                    dueDate: workitem.due_date,
                    status: workitem.status === 'TODO' ? 'NEW' : workitem.status === 'DONE' ? 'COMPLETED' : workitem.status,
                    description: workitem.description || '',
                    tool: workitem.tool || '',
                    adhoc: workitem.adhoc || false,
                    currentActivities: currentActivities,
                    defVerId: instance && instance.defVersion ? instance.defVersion : null,
                    output: workitem.output || '',
                    // 에이전트 중간 결과 — 오케스트레이션 워커가 사용자 답을 기다릴 때 awaiting_user_input 을 남긴다(spec 018)
                    draft: workitem.draft || null,
                    log: workitem.log || '',
                    orchestration: workitem.agent_orch || '',
                    agentMode: workitem.agent_mode || '',
                    version_tag: workitem.version_tag || null,
                    version: workitem.version || null
                },
                activity: {
                    name: workitem.activity_name || '',
                    tracingTag: workitem.activity_id || '',
                    parameters: parameters || [],
                    outParameterContext: outParameterContext || {},
                    // tool은 WorkItem UI에서 분기 처리에 사용됨 (urlHandler/formHandler 등)
                    tool: activityInfo && (activityInfo as any).tool ? (activityInfo as any).tool : workitem.tool || '',
                    instruction: activityInfo && activityInfo.instruction ? activityInfo.instruction : '',
                    checkpoints: activityInfo && activityInfo.checkpoints ? activityInfo.checkpoints : [],
                    pythonCode: activityInfo && activityInfo.pythonCode ? activityInfo.pythonCode : '',
                    type: activityInfo && activityInfo.type ? activityInfo.type : ''
                },
                parameterValues: parameterValues || {},
                raw: workitem
            };
            return newWorkItem;
        } catch (e) {
            //@ts-ignore
            throw new Error(e.message);
        }
    }

    /**
     * 태스크 반송(이전 단계 담당자에게 재처리 요청) - uEngine 모드에서 구현됨
     * ProcessGPT 모드에서도 필요하다면 아래 2개 메서드를 ProcessGPT 백엔드 사양에 맞게 구현하세요.
     *
     * - 조회: GET  `/work-item/{taskId}/return/availability`
     * - 실행: POST `/work-item/{taskId}/return`
     */
    async getTaskReturnAvailability(taskId: string): Promise<any> {
        throw new Error(
            '[ProcessGPTBackend] 태스크 반송 기능은 현재 uEngine 모드에서 구현되었습니다. ' +
            'ProcessGPT 모드에서는 백엔드 API(예: GET `/work-item/{taskId}/return/availability`)를 먼저 제공한 뒤 구현해주세요.'
        );
    }

    async returnTask(taskId: string, payload: any): Promise<any> {
        throw new Error(
            '[ProcessGPTBackend] 태스크 반송 기능은 현재 uEngine 모드에서 구현되었습니다. ' +
            'ProcessGPT 모드에서는 백엔드 API(예: POST `/work-item/{taskId}/return`)를 먼저 제공한 뒤 구현해주세요.'
        );
    }

    /**
     * 태스크 SKIP(건너뛰기) - uEngine 모드에서 구현됨
     * ProcessGPT 모드에서도 필요하다면 아래 2개 메서드를 ProcessGPT 백엔드 사양에 맞게 구현하세요.
     *
     * - 조회: GET  `/work-item/{taskId}/skip/availability`
     * - 실행: POST `/work-item/{taskId}/skip`
     */
    async getTaskSkipAvailability(taskId: string): Promise<any> {
        throw new Error(
            '[ProcessGPTBackend] 태스크 SKIP 기능은 현재 uEngine 모드에서 구현되었습니다. ' +
            'ProcessGPT 모드에서는 백엔드 API(예: GET `/work-item/{taskId}/skip/availability`)를 먼저 제공한 뒤 구현해주세요.'
        );
    }

    async skipTask(taskId: string, payload: any): Promise<any> {
        throw new Error(
            '[ProcessGPTBackend] 태스크 SKIP 기능은 현재 uEngine 모드에서 구현되었습니다. ' +
            'ProcessGPT 모드에서는 백엔드 API(예: POST `/work-item/{taskId}/skip`)를 먼저 제공한 뒤 구현해주세요.'
        );
    }

    async getTask(taskId: string) {
        try {
            const task = await storage.getObject('todolist', { key: 'id', match: { id: taskId } });
            return this.convertKeysToCamelCase(task);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getWorkList(options?: any) {
        try {
            const filter: any = withTenantMatch({ match: {} });
            if (options && options.match) {
                filter.match = { ...filter.match, ...options.match };
            }

            if (options && options.status) {
                filter.match.status = options.status;
            }

            if (options && options.projectId) {
                filter.match.project_id = options.projectId;
            }

            if (options && options.instId) {
                filter.match.root_proc_inst_id = options.instId;
            }

            if (options && options.userId) {
                filter.like = {
                    key: 'user_id',
                    value: `%${options.userId}%`
                };
            }

            if (options && options.orderBy) {
                filter.orderBy = options.orderBy;
                filter.sort = options.sort || 'asc';
            }

            let list = await storage.list('todolist', filter);
            if (list.length === 0) {
                //자식인스턴스 워크아이템 조회
                if (options && options.instId) {
                    filter.match.proc_inst_id = options.instId;
                    delete filter.match.root_proc_inst_id;
                }
                list = await storage.list('todolist', filter);
            }

            list = list.filter((item: any) => !((!item.tool || item.tool === '') && item.description === 'start event'));

            // 페이지네이션 처리
            let paginatedList = list;
            if (options && options.page !== undefined && options.size) {
                const page = options.page || 0;
                const size = options.size || 20;
                const startIndex = page * size;
                const endIndex = startIndex + size;
                paginatedList = list.slice(startIndex, endIndex);
            }

            return paginatedList.map((item: any) => {
                return this.returnWorkItemObject(item);
                // return {
                //     taskId: item.id,
                //     defId: item.proc_def_id,
                //     endpoint: item.user_id,
                //     instId: item.proc_inst_id,
                //     rootInstId: null,
                //     startDate: item.start_date,
                //     endDate: item.end_date,
                //     dueDate: item.due_date,
                //     status: item.status,
                //     name: item.activity_name || "",
                //     tracingTag: item.activity_id || "",
                //     description: item.description || "",
                //     tool: item.tool || "",
                //     instName: item.proc_inst_name || "",
                //     projectId: item.project_id || null,
                //     adhoc: item.adhoc || false,
                //     output: item.output || ""
                // }
            });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * 사이드바 인스턴스의 「내 업무 N」 칩 — 지금 내가 처리할 업무 수를 최상위 인스턴스별로.
     * 세는 규칙은 utils/instanceListDisplay 의 countMyOpenWorkByInstance(「나의 업무」 진행 중 · 보류/반송 칸과 같다).
     * 칩에 필요한 칸만 읽는다(업무 행의 output 은 클 수 있다).
     */
    async getMyOpenWorkCountByInstance(): Promise<Record<string, number>> {
        const uid = localStorage.getItem('uid');
        if (!uid) return {};
        const filter: any = withTenantMatch({ match: {} });
        filter.key = 'user_id,status,proc_inst_id,root_proc_inst_id,tool,description';
        filter.inArray = { column: 'status', values: MY_OPEN_WORK_STATUSES };
        filter.like = { key: 'user_id', value: `%${uid}%` };
        const rows = await storage.list('todolist', filter);
        return countMyOpenWorkByInstance(rows || [], uid);
    }

    async putWorkItem(taskId: string, workItem: any) {
        try {
            // id와 변경할 필드만 포함하여 upsert
            const putObj = { id: taskId, ...workItem };
            console.log('putObj 업데이트할 데이터:', putObj);
            return await storage.putObject('todolist', putObj);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async putWorklist(taskId: string, workItem: any) {
        try {
            let result: any = null;
            if (!workItem.instId || workItem.status != 'DONE') {
                if (workItem.adhoc && !workItem.tool) workItem.tool = 'formHandler:defaultform'; // adhoc 작업인 경우 tool을 defaultform으로 설정
                const putObj = {
                    id: taskId || this.uuid(),
                    proc_def_id: workItem.defId || workItem.defId,
                    user_id: workItem.endpoint || localStorage.getItem('email'),
                    proc_inst_id: workItem.instId || workItem.parent,
                    start_date: workItem.startDate || workItem.startDate,
                    end_date: workItem.endDate || workItem.endDate,
                    due_date: workItem.dueDate || workItem.dueDate,
                    status: workItem.status || workItem.status,
                    activity_id: workItem.tracingTag || workItem.title,
                    activity_name: workItem.title || workItem.name,
                    description: workItem.description || null,
                    reference_ids: workItem.referenceIds || null,
                    tool: workItem.tool || null,
                    adhoc: workItem.adhoc || null,
                    project_id: workItem.projectId || null
                };
                await storage.putObject('todolist', putObj);

                const _currentEmail = localStorage.getItem('email');
                const _currentUuid = (() => {
                    try {
                        return JSON.parse(localStorage.getItem('sb-127-auth-token') || '{}')?.user?.id;
                    } catch {
                        return null;
                    }
                })();
                if (
                    (workItem.status === 'IN_PROGRESS' || workItem.status === 'PENDING') &&
                    putObj.user_id &&
                    putObj.user_id !== _currentEmail &&
                    putObj.user_id !== _currentUuid
                ) {
                    await this.sendNotification({
                        userId: putObj.user_id,
                        type: 'workitem_bpm',
                        title: putObj.activity_name || '새 할 일',
                        description: putObj.proc_def_id || null,
                        url: '/todolist',
                        fromUserId: localStorage.getItem('email') || undefined
                    });
                }

                if (workItem.status == 'IN_PROGRESS' || workItem.status == 'PENDING') {
                    const putInst = {
                        proc_inst_id: workItem.instId,
                        current_activity_ids: [workItem.tracingTag || workItem.title]
                    };
                    await storage.putObject('bpm_proc_inst', putInst);
                }
            } else {
                // instance workItem
                const answer = {
                    activity_id: workItem.tracingTag || workItem.title,
                    status_to_change: workItem.status
                };
                result = await this.putWorkItemComplete(taskId, answer);
                // 다음 액티비티로 넘어가지 못한 경우
                if (result.cannotProceedErrors && result.cannotProceedErrors.length > 0) {
                    result.errors = result.cannotProceedErrors;
                    const dataNotExist = result.cannotProceedErrors.find((item: any) => item.type === 'DATA_FIELD_NOT_EXIST');
                    if (!dataNotExist) {
                        throw new Error(result.cannotProceedErrors.map((item: any) => item.reason).join('\n'));
                    }
                }
            }
            return result;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async deleteWorkItem(taskId: string) {
        try {
            await storage.delete(`todolist/${taskId}`, { key: 'id' });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getFormDefinition(formName: string) {
        try {
            const form = await storage.getString(`form_def/${formName}`, { key: 'key' });
            if (form && form.html) {
                return form.html;
            }
            return null;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getFormFields(formId?: string, activityId?: string, procDefId?: string) {
        try {
            let data = null;
            if (formId) {
                data = await storage.getObject('form_def', {
                    match: {
                        id: formId,
                        tenant_id: window.$tenantName
                    }
                });
            } else if (activityId && procDefId) {
                data = await storage.getObject('form_def', {
                    match: {
                        proc_def_id: procDefId,
                        activity_id: activityId,
                        tenant_id: window.$tenantName
                    }
                });
            } else {
                console.error('formId or activityId and procDefId is required');
                return null;
            }
            return data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    private getPreviousActivities(activityId: string, definition: any) {
        if (!definition || !definition.sequences || !definition.activities) {
            return [];
        }

        const sequences = definition.sequences;
        const activities = definition.activities;
        const subProcesses = definition.subProcesses || [];
        const previousActivities = new Set<string>();
        const visited = new Set<string>();

        // 특정 액티비티로 들어오는 시퀀스를 찾아서 이전 액티비티들을 재귀적으로 탐색
        const findPreviousActivities = (targetId: string) => {
            if (visited.has(targetId)) {
                return; // 순환 참조 방지
            }
            visited.add(targetId);

            // targetId로 들어오는 시퀀스들을 찾음
            const incomingSequences = sequences.filter((seq: any) => seq.target === targetId);

            for (const sequence of incomingSequences) {
                const sourceId = sequence.source;

                // 소스가 액티비티나 서브프로세스인지 확인 (events, gateways 제외)
                // 서브프로세스도 자체 워크아이템/폼 산출물을 가지는 유효한 이전 단계이므로 포함한다.
                const sourceActivity = activities.find((act: any) => act.id === sourceId);
                const sourceSubProcess = !sourceActivity && subProcesses.find((sp: any) => sp.id === sourceId);
                if (sourceActivity || sourceSubProcess) {
                    previousActivities.add(sourceId);
                    // 재귀적으로 더 이전 액티비티들을 찾음
                    findPreviousActivities(sourceId);
                } else {
                    // 소스가 gateway나 event인 경우에도 재귀적으로 탐색
                    findPreviousActivities(sourceId);
                }
            }
        };

        findPreviousActivities(activityId);

        // Set을 배열로 변환하고 액티비티/서브프로세스 객체들을 반환
        return Array.from(previousActivities)
            .map((actId) => activities.find((act: any) => act.id === actId) || subProcesses.find((sp: any) => sp.id === actId))
            .filter((act) => act !== undefined);
    }

    // 액티비티가 속한 서브프로세스를 찾는 헬퍼 함수
    // id로 서브프로세스 자체를 재귀적으로 찾는 함수 (중첩된 서브프로세스 포함)
    private findSubProcessById(definition: any, subProcessId: string): any {
        if (!definition || !definition.subProcesses || definition.subProcesses.length === 0) {
            return null;
        }

        for (const subProcess of definition.subProcesses) {
            if (subProcess.id === subProcessId) {
                return subProcess;
            }
            if (subProcess.children) {
                const nestedSubProcess = this.findSubProcessById(subProcess.children, subProcessId);
                if (nestedSubProcess) {
                    return nestedSubProcess;
                }
            }
        }
        return null;
    }

    private findSubProcessContainingActivity(activityId: string, definition: any): any {
        if (!definition.subProcesses || definition.subProcesses.length === 0) {
            return null;
        }

        for (const subProcess of definition.subProcesses) {
            if (subProcess.children && subProcess.children.activities) {
                const foundActivity = subProcess.children.activities.find((act: any) => act.id === activityId);
                if (foundActivity) {
                    return subProcess;
                }
            }
            // activityId 자체가 (중첩된) 서브프로세스의 id인 경우, 그 부모 서브프로세스를 찾음
            // (서브프로세스 경계 바깥으로 거슬러 올라갈 때 필요)
            if (subProcess.children && Array.isArray(subProcess.children.subProcesses)) {
                const foundChildSubProcess = subProcess.children.subProcesses.find((sp: any) => sp.id === activityId);
                if (foundChildSubProcess) {
                    return subProcess;
                }
            }
            // 중첩된 서브프로세스도 확인
            if (subProcess.children) {
                const nestedSubProcess = this.findSubProcessContainingActivity(activityId, subProcess.children);
                if (nestedSubProcess) {
                    return nestedSubProcess;
                }
            }
        }
        return null;
    }

    // 시퀀스 상 targetId 바로 이전(활동 또는 서브프로세스)의 id를 scope 내에서 찾음.
    // scope는 루트 definition 또는 특정 서브프로세스의 children 일 수 있다.
    private findNearestPredecessorInScope(targetId: string, scope: any): string | null {
        if (!scope || !scope.sequences) {
            return null;
        }
        const activities = scope.activities || [];
        const subProcesses = scope.subProcesses || [];
        const visited = new Set<string>();
        const queue: string[] = [targetId];

        while (queue.length > 0) {
            const currentTarget = queue.shift() as string;
            if (visited.has(currentTarget)) continue;
            visited.add(currentTarget);

            const incomingFlows = scope.sequences.filter((seq: any) => seq.target === currentTarget);
            for (const flow of incomingFlows) {
                const sourceId = flow.source;
                const isActivity = activities.some((act: any) => act.id === sourceId);
                const isSubProcess = subProcesses.some((sp: any) => sp.id === sourceId);
                if (isActivity || isSubProcess) {
                    return sourceId;
                }
                queue.push(sourceId);
            }
        }
        return null;
    }

    // 런타임 워크아이템 화면에서 사용하는, 서브프로세스 경계를 인식하는 '바로 이전 단계' 조회.
    // 현재 액티비티가 서브프로세스 내부에 있으면 그 내부에서 먼저 찾고, 없으면
    // (서브프로세스의 첫 액티비티인 경우) 서브프로세스 자체의 이전 단계로 거슬러 올라간다.
    async getPreviousStepId(activityId: string, definition: any): Promise<string | null> {
        if (!definition) return null;

        const containingSubProcess = this.findSubProcessContainingActivity(activityId, definition);
        const scope = containingSubProcess ? containingSubProcess.children : definition;

        const localResult = this.findNearestPredecessorInScope(activityId, scope);
        if (localResult) {
            return localResult;
        }

        if (containingSubProcess) {
            return this.getPreviousStepId(containingSubProcess.id, definition);
        }

        return null;
    }

    // 서브프로세스를 고려하여 이전 액티비티들을 찾는 함수
    private getPreviousActivitiesWithSubProcess(activityId: string, definition: any) {
        const allPreviousActivities = [];

        // 1. 액티비티가 루트 프로세스에 있는지 서브프로세스에 있는지 확인
        const subProcess = this.findSubProcessContainingActivity(activityId, definition);

        if (subProcess) {
            // 2. 서브프로세스 내부에서 이전 액티비티들을 찾음
            const subProcessActivities = this.getPreviousActivities(activityId, subProcess.children);
            allPreviousActivities.push(...subProcessActivities);

            // 3. 루트 프로세스에서 해당 서브프로세스 이전의 액티비티들을 찾음
            const rootPreviousActivities = this.getPreviousActivities(subProcess.id, definition);
            allPreviousActivities.push(...rootPreviousActivities);

            // 4. 루트 프로세스의 이전 액티비티들 중에 서브프로세스가 있다면,
            //    그 서브프로세스 내부의 모든 액티비티들도 포함
            for (const rootActivity of rootPreviousActivities) {
                if (rootActivity.type === 'subProcess' && rootActivity.children) {
                    const subProcessAllActivities = this.getAllActivitiesFromDefinition(rootActivity.children);
                    allPreviousActivities.push(...subProcessAllActivities);
                }
            }
        } else {
            // 루트 프로세스의 액티비티인 경우 기존 로직 사용
            const rootActivities = this.getPreviousActivities(activityId, definition);
            allPreviousActivities.push(...rootActivities);

            // 이전 액티비티들 중에 서브프로세스가 있다면,
            // 그 서브프로세스 내부의 모든 액티비티들도 포함
            for (const activity of rootActivities) {
                if (activity.type === 'subProcess' && activity.children) {
                    const subProcessAllActivities = this.getAllActivitiesFromDefinition(activity.children);
                    allPreviousActivities.push(...subProcessAllActivities);
                }
            }
        }

        // 중복 제거 (id 기준)
        const uniqueActivities = [];
        const activityIds = new Set();
        for (const activity of allPreviousActivities) {
            if (!activityIds.has(activity.id)) {
                activityIds.add(activity.id);
                uniqueActivities.push(activity);
            }
        }

        return uniqueActivities;
    }

    // Definition에서 모든 액티비티들을 추출하는 헬퍼 함수
    private getAllActivitiesFromDefinition(definition: any): any[] {
        const allActivities = [];

        if (definition.activities) {
            allActivities.push(...definition.activities);
        }

        if (definition.subProcesses) {
            for (const subProcess of definition.subProcesses) {
                if (subProcess.children) {
                    const subActivities = this.getAllActivitiesFromDefinition(subProcess.children);
                    allActivities.push(...subActivities);
                }
            }
        }

        return allActivities;
    }

    async getPreviousForms(activityId: string, definition?: any) {
        try {
            if (definition) {
                const prevActivities = this.getPreviousActivitiesWithSubProcess(activityId, definition);

                if (prevActivities.length > 0) {
                    const formPromises = prevActivities.map(async (activity: any) => {
                        // tool이 formHandler로 시작하는 경우만 처리
                        if (!activity.tool || !activity.tool.startsWith('formHandler:')) {
                            return null;
                        }

                        const formId = activity.tool.split('formHandler:')[1];
                        const form = await storage.getObject('form_def', {
                            match: {
                                id: formId,
                                tenant_id: window.$tenantName
                            }
                        });

                        if (form) {
                            // DB에 저장된 경우
                            form['title'] = activity.name;
                            form['activityId'] = activity.id;
                            return form;
                        } else {
                            // DB에 저장 전인 경우 > 로컬스토리지에서 조회
                            const formHtml = localStorage.getItem(formId);
                            if (formHtml) {
                                const fields = this.extractFields(formHtml);
                                return {
                                    id: formId,
                                    activityId: activity.id,
                                    title: activity.name || activity.id,
                                    html: formHtml,
                                    fields_json: fields
                                };
                            }
                        }
                        return null;
                    });

                    const formResults = await Promise.all(formPromises);
                    const validForms = formResults.filter((form) => form !== null);
                    return validForms;
                }
            }
            return [];
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * 프로세스 정의 체계도 조회
     * @returns
     */
    async getProcessDefinitionMap() {
        try {
            const isPal = window.$pal;
            const options = {
                match: {
                    key: 'proc_map',
                    tenant_id: window.$tenantName
                }
            };
            const procMap = await storage.getObject('configuration', options);
            if (procMap && procMap.value) {
                const renameLabels = (obj: any) => {
                    if (obj instanceof Array) {
                        obj.forEach((item) => renameLabels(item));
                    } else if (obj instanceof Object) {
                        if (obj.hasOwnProperty('label')) {
                            obj.name = obj.label;
                            delete obj.label;
                        }
                        Object.values(obj).forEach((value) => renameLabels(value));
                    }
                };
                renameLabels(procMap.value);

                // 권한 체크: PAL 모드 여부와 관계없이 권한이 설정되어 있으면 필터링 적용
                const usePermissions = await this.checkUsePermissions();
                const role = localStorage.getItem('role');
                const isAdmin = localStorage.getItem('isAdmin') === 'true';

                // superAdmin이거나 권한 설정이 없으면 전체 반환
                if (role === 'superAdmin' || !usePermissions) {
                    return procMap.value;
                }

                // 관리자는 전체 볼 수 있음 (권한 설정은 일반 사용자에게만 적용)
                if (isAdmin) {
                    return procMap.value;
                }

                // 일반 사용자는 권한에 따라 필터링
                const filteredMap = await this.filterProcDefMap(procMap.value);
                return filteredMap;
            }
            return {};
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async putProcessDefinitionMap(editedMap: any) {
        try {
            const isPal = window.$pal;
            const options = {
                match: {
                    key: 'proc_map',
                    tenant_id: window.$tenantName
                },
                column: 'uuid'
            };
            const procMapId = await storage.getString('configuration', options);
            let updatedProcMap: any = null;
            const role = localStorage.getItem('role');
            if (role !== 'superAdmin' && isPal) {
                const existingProcMap = await storage.getObject('configuration', options);
                const usePermissions = await this.checkUsePermissions();
                if (usePermissions) {
                    updatedProcMap = await this.mergeProcessMaps(existingProcMap.value, editedMap);
                } else {
                    updatedProcMap = editedMap;
                }
                // console.log("병합한 프로세스 정의 체계도 ", updatedProcMap);
            } else {
                updatedProcMap = editedMap;
            }

            const putObj = {
                uuid: typeof procMapId === 'string' ? procMapId : this.uuid(),
                key: 'proc_map',
                value: updatedProcMap,
                tenant_id: window.$tenantName
            };
            await storage.putObject('configuration', putObj, { onConflict: 'key,tenant_id' });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * 메트릭스 맵 저장 (2D 매트릭스 뷰)
     * @param metricsData 저장할 메트릭스 데이터
     */
    async putMetricsMap(metricsData: any) {
        try {
            const options = {
                match: {
                    key: 'metrics',
                    tenant_id: window.$tenantName
                },
                column: 'uuid'
            };
            const metricsMapId = await storage.getString('configuration', options);

            const putObj = {
                uuid: typeof metricsMapId === 'string' ? metricsMapId : this.uuid(),
                key: 'metrics',
                value: metricsData,
                tenant_id: window.$tenantName
            };
            await storage.putObject('configuration', putObj, { onConflict: 'key,tenant_id' });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * 메트릭스 맵 조회 (2D 매트릭스 뷰)
     * @returns 메트릭스 데이터 (domains, mega_processes, processes)
     */
    async getMetricsMap() {
        try {
            const options = {
                match: {
                    key: 'metrics',
                    tenant_id: window.$tenantName
                }
            };
            const metricsMap = await storage.getObject('configuration', options);
            if (metricsMap && metricsMap.value) {
                return metricsMap.value;
            }
            // 기본 구조 반환
            return {
                domains: [],
                mega_processes: [],
                processes: []
            };
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * 프로세스 정의 체계도(proc_map)의 프로세스 이름 동기화
     *
     * 프로세스 정의(proc_def) 저장 시 이름이 변경되면
     * 정의 체계도(configuration 테이블의 proc_map)에 있는 동일한 ID의 프로세스 이름도 자동으로 업데이트
     *
     * @param procDefId - 업데이트할 프로세스 정의 ID
     * @param newName - 새로운 프로세스 이름
     *
     * 특징:
     * - tenant_id 기반 격리: 현재 테넌트의 proc_map만 조회/수정
     * - uuid 기반 업데이트: 다른 테넌트 데이터 보호
     * - 동일 ID 전체 업데이트: proc_map 내 모든 동일 ID의 이름 일괄 변경
     */
    async updateProcessNameInMap(procDefId: string, newName: string) {
        try {
            // 현재 테넌트의 proc_map만 조회
            const options = {
                match: {
                    key: 'proc_map',
                    tenant_id: window.$tenantName
                }
            };
            const procMapRecord = await storage.getObject('configuration', options);

            if (!procMapRecord || !procMapRecord.value || !procMapRecord.value.mega_proc_list) {
                return;
            }

            let isUpdated = false;

            // mega > major > sub 계층 구조를 순회하며 동일 ID의 이름 업데이트
            procMapRecord.value.mega_proc_list.forEach((megaProc: any) => {
                if (megaProc.major_proc_list) {
                    megaProc.major_proc_list.forEach((majorProc: any) => {
                        if (majorProc.sub_proc_list) {
                            majorProc.sub_proc_list.forEach((subProc: any) => {
                                if (subProc.id === procDefId) {
                                    subProc.name = newName;
                                    isUpdated = true;
                                }
                            });
                        }
                    });
                }
            });

            // uuid 기반으로 현재 테넌트의 proc_map만 업데이트
            if (isUpdated) {
                const { error } = await window.$supabase
                    .from('configuration')
                    .update({
                        value: procMapRecord.value
                    })
                    .eq('uuid', procMapRecord.uuid);

                if (error) {
                    throw new Error(error.message);
                }
            }
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getBSCard() {
        try {
            const options = {
                match: {
                    key: 'strategy'
                },
                column: 'uuid'
            };
            const card = await storage.getObject(`configuration`, options);
            return card;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }
    async putBSCard(card: any) {
        try {
            const options = {
                match: {
                    key: 'strategy'
                },
                column: 'uuid'
            };

            const existing = await storage.getString('configuration', options);

            const uuid = typeof existing === 'string' ? existing : this.uuid();

            const putObj = {
                uuid,
                key: 'strategy',
                value: card,
                tenant_id: window.$tenantName
            };

            await storage.putObject('configuration', putObj, { onConflict: 'key,tenant_id' });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    // =========================
    // Business Rule (비즈니스 규칙)
    // - UI에는 JSON을 노출하지 않는다. (내부 데이터)
    // - 백엔드 미구현 환경에서는 localStorage 기반 mock을 사용한다.
    // =========================
    __brStorageKey() {
        return 'uengine_business_rules_v1';
    }
    __loadRulesFromStorage() {
        try {
            const raw = localStorage.getItem(this.__brStorageKey());
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [];
        }
    }
    __saveRulesToStorage(rules: any[]) {
        try {
            localStorage.setItem(this.__brStorageKey(), JSON.stringify(rules));
        } catch (e) {
            // ignore
        }
    }

    async listBusinessRules() {
        // raw definition 저장소에서 목록 생성
        const map = this.__loadBrRawMap();
        const entries = Object.entries(map).filter(([k]) => String(k).startsWith('business-rules/'));

        const results = entries
            .map(([k, v]) => {
                const idFromKey = String(k).split('/').pop() || '';
                try {
                    const parsed = v ? JSON.parse(v) : null;
                    return {
                        id: parsed?.id ?? idFromKey,
                        name: parsed?.name ?? idFromKey,
                        description: parsed?.description ?? ''
                    };
                } catch (e) {
                    return { id: idFromKey, name: idFromKey, description: '' };
                }
            })
            .filter((r: any) => r && r.id);

        return results.sort((a: any, b: any) => String(a?.name ?? '').localeCompare(String(b?.name ?? '')));
    }

    async getBusinessRule(ruleId: string) {
        if (!ruleId) return null;
        const raw = await this.getRawDefinition(`business-rules/${ruleId}`, { type: 'rule' });
        if (!raw) return null;

        const parsedJson = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const dmnXml =
            (typeof parsedJson?.dmnXml === 'string' ? parsedJson.dmnXml : '') ||
            (typeof parsedJson?.ruleJson?.dmnXml === 'string' ? parsedJson.ruleJson.dmnXml : '');

        // 저장본이 dmnXml만 가지고 있으므로, 화면에서 필요한 inputs/rules는 dmnXml로부터 즉석에서 구성한다.
        if (dmnXml) {
            const parsed = dmnXmlToBusinessRule(dmnXml);
            if (parsed) {
                return {
                    ...parsedJson,
                    dmnXml,
                    inputs: parsed.inputs || [],
                    rules: parsed.rules || []
                };
            }
        }

        return { ...parsedJson, dmnXml };
    }

    async saveBusinessRule(rule: any, _options?: { isNew?: boolean }) {
        const toSave = { ...(rule || {}) };
        if (!toSave.id) toSave.id = this.uuid();

        // 저장 포맷을 uEngine과 동일하게 "dmnXml 단일 진실원천"으로 둔다.
        let dmnXml = typeof toSave?.dmnXml === 'string' ? toSave.dmnXml : '';
        if (!dmnXml || !String(dmnXml).trim()) {
            try {
                dmnXml = businessRuleToDmnXml({
                    id: toSave?.id,
                    name: toSave?.name,
                    description: toSave?.description,
                    inputs: Array.isArray(toSave?.inputs) ? toSave.inputs : [],
                    rules: Array.isArray(toSave?.rules) ? toSave.rules : []
                });
            } catch (e) {
                dmnXml = '';
            }
        }

        const payload = {
            id: toSave.id,
            name: toSave.name ?? '',
            description: toSave.description ?? '',
            dmnXml
        };

        await this.putRawDefinition(JSON.stringify(payload), `business-rules/${toSave.id}`, { type: 'rule' });
        return { id: toSave.id };
    }

    async deleteBusinessRule(ruleId: string): Promise<void> {
        // ProcessGPT 모드에서는 삭제 기능 미지원
        console.warn(`[ProcessGPT] deleteBusinessRule은 ProcessGPT 모드에서 지원되지 않습니다. ruleId: ${ruleId}`);
        return null as any;
    }

    // =========================
    // Business Rule Test (룰 테스트 실행)
    // =========================
    async executeBusinessRule(ruleId: string, inputs: Record<string, any>): Promise<any> {
        const startedAt = performance.now();
        const rule = await this.getBusinessRule(ruleId);
        if (!rule) {
            throw new Error('룰을 찾을 수 없습니다.');
        }

        const rules = Array.isArray(rule.rules) ? rule.rules : [];
        const matchedRuleIndex = rules.findIndex((candidate: any) => this.__matchesBusinessRule(candidate, inputs || {}));
        const matchedRule = matchedRuleIndex >= 0 ? rules[matchedRuleIndex] : null;
        const result = matchedRule?.result || {};

        return {
            outcome: result.outcome ?? result.value ?? 'none',
            note: result.note ?? '',
            matchedRuleIndex: matchedRuleIndex >= 0 ? matchedRuleIndex : undefined,
            executionTime: Math.round(performance.now() - startedAt)
        };
    }

    async saveRuleTestCase(ruleId: string, testCase: any): Promise<void> {
        if (!ruleId || !testCase) {
            throw new Error('룰 ID와 테스트 케이스가 필요합니다.');
        }

        const testCaseId = testCase.id || this.uuid();
        const testCaseData = {
            ...testCase,
            id: testCaseId,
            ruleId,
            updatedAt: new Date().toISOString(),
            createdAt: testCase.createdAt || new Date().toISOString()
        };

        await this.putRawDefinition(
            JSON.stringify(testCaseData),
            `businessRules/${encodeURIComponent(ruleId)}/testCases/${encodeURIComponent(testCaseId)}`,
            { type: 'json' }
        );
    }

    async getRuleTestCases(ruleId: string): Promise<any[]> {
        if (!ruleId) return [];

        const prefix = `businessRules/${encodeURIComponent(ruleId)}/testCases/`;
        const map = this.__loadTestRawMap();
        return Object.entries(map)
            .filter(([key]) => key.startsWith(prefix))
            .map(([key, raw]) => {
                try {
                    const testCase = typeof raw === 'string' ? JSON.parse(raw) : raw;
                    const fileName = key.slice(prefix.length);
                    return {
                        id: testCase.id || fileName,
                        name: testCase.name || fileName,
                        inputs: testCase.inputs || {},
                        expectedOutcome: testCase.expectedOutcome,
                        expectedNote: testCase.expectedNote,
                        createdAt: testCase.createdAt,
                        updatedAt: testCase.updatedAt
                    };
                } catch (e) {
                    return null;
                }
            })
            .filter(Boolean)
            .sort((a: any, b: any) => {
                const dateA = new Date(a.updatedAt || a.createdAt || 0).getTime();
                const dateB = new Date(b.updatedAt || b.createdAt || 0).getTime();
                return dateB - dateA;
            });
    }

    async deleteRuleTestCase(ruleId: string, testCaseId: string): Promise<void> {
        if (!ruleId || !testCaseId) {
            throw new Error('룰 ID와 테스트 케이스 ID가 필요합니다.');
        }

        const map = this.__loadTestRawMap();
        const key = `businessRules/${encodeURIComponent(ruleId)}/testCases/${encodeURIComponent(testCaseId)}`;
        delete map[key];
        this.__saveTestRawMap(map);
    }

    __matchesBusinessRule(rule: any, inputs: Record<string, any>) {
        const conditions = Array.isArray(rule?.conditions) ? rule.conditions : [];
        if (conditions.length === 0) return true;
        return conditions.every((condition: any) => this.__matchesBusinessCondition(condition, inputs));
    }

    __matchesBusinessCondition(condition: any, inputs: Record<string, any>) {
        const key = condition?.key || condition?.item;
        const actual = inputs?.[key];
        const expected = condition?.value;
        switch (condition?.operator) {
            case 'ne':
                return actual !== expected;
            case 'gt':
                return Number(actual) > Number(expected);
            case 'gte':
                return Number(actual) >= Number(expected);
            case 'lt':
                return Number(actual) < Number(expected);
            case 'lte':
                return Number(actual) <= Number(expected);
            case 'contains':
                return String(actual ?? '').includes(String(expected ?? ''));
            case 'notContains':
                return !String(actual ?? '').includes(String(expected ?? ''));
            case 'startsWith':
                return String(actual ?? '').startsWith(String(expected ?? ''));
            case 'endsWith':
                return String(actual ?? '').endsWith(String(expected ?? ''));
            case 'eq':
            default:
                return actual === expected;
        }
    }

    async filterProcDefMap(map: any) {
        // 사용자 권한에 따라 필터링 (user, organization, org_group 모두 체크)
        const uid = localStorage.getItem('uid');
        if (!uid) {
            return {};
        }

        try {
            // 1. 사용자의 조직 목록 가져오기
            const { getCurrentUserOrganizations } = await import('@/utils/organizationUtils');
            const userOrganizations = await getCurrentUserOrganizations();

            // 2. 사용자가 속한 조직 그룹 가져오기
            const userOrgGroupIds: string[] = [];
            if (userOrganizations.length > 0) {
                try {
                    const orgGroups = await this.getOrgChartGroupList();
                    for (const group of orgGroups) {
                        // group.team_ids 배열에 사용자 조직이 포함되어 있는지 확인
                        const groupTeams = await storage.list('org_chart_group_teams', { match: { group_id: group.id } });
                        const groupTeamIds = groupTeams.map((t: any) => t.team_id);
                        const hasUserOrg = userOrganizations.some((orgId) => groupTeamIds.includes(orgId));
                        if (hasUserOrg) {
                            userOrgGroupIds.push(group.id);
                        }
                    }
                } catch (e) {
                    console.warn('[filterProcDefMap] 조직 그룹 조회 실패:', e);
                }
            }

            // 3. 모든 유형의 권한 조회 (user, organization, org_group)
            const allPermissions: any[] = [];

            // 3-1. 직접 사용자 권한 (target_type='user' 또는 legacy 권한)
            const userPermissions = await storage.list('user_permissions', {
                match: { user_id: uid, tenant_id: window.$tenantName }
            });
            if (userPermissions && userPermissions.length > 0) {
                // target_type이 'user'이거나 없는 경우만 추가 (legacy 호환)
                const filteredUserPerms = userPermissions.filter((p: any) => !p.target_type || p.target_type === 'user');
                allPermissions.push(...filteredUserPerms);
            }

            // 3-2. 조직 권한 (사용자가 속한 조직에 부여된 권한)
            for (const orgId of userOrganizations) {
                const orgPermissions = await storage.list('user_permissions', {
                    match: { organization_id: orgId, target_type: 'organization', tenant_id: window.$tenantName }
                });
                if (orgPermissions && orgPermissions.length > 0) {
                    allPermissions.push(...orgPermissions);
                }
            }

            // 3-3. 조직 그룹 권한
            for (const groupId of userOrgGroupIds) {
                const groupPermissions = await storage.list('user_permissions', {
                    match: { org_group_id: groupId, target_type: 'org_group', tenant_id: window.$tenantName }
                });
                if (groupPermissions && groupPermissions.length > 0) {
                    allPermissions.push(...groupPermissions);
                }
            }

            // 4. 모든 권한에서 사용자에게 readable이 true인 프로세스 ID 추출
            const accessibleProcDefIds = new Set<string>();
            for (const permission of allPermissions) {
                if (permission.readable === true) {
                    if (permission.proc_def_id) {
                        accessibleProcDefIds.add(permission.proc_def_id);
                    }
                    if (permission.proc_def_ids) {
                        this.extractProcDefIds(permission.proc_def_ids, accessibleProcDefIds);
                    }
                }
            }

            // 5. 권한이 설정된 모든 프로세스 ID 조회 (제한된 프로세스 목록)
            const restrictedProcDefIds = new Set<string>();
            try {
                const allDefinedPermissions = await storage.list('user_permissions', {
                    match: { tenant_id: window.$tenantName }
                });
                if (allDefinedPermissions && allDefinedPermissions.length > 0) {
                    for (const perm of allDefinedPermissions) {
                        if (perm.proc_def_id) {
                            restrictedProcDefIds.add(perm.proc_def_id);
                        }
                        if (perm.proc_def_ids) {
                            this.extractProcDefIds(perm.proc_def_ids, restrictedProcDefIds);
                        }
                    }
                }
            } catch (e) {
                console.warn('[filterProcDefMap] 전체 권한 목록 조회 실패:', e);
            }

            // 6. 원본 맵에서 필터링
            // - 권한이 정의되지 않은 프로세스: 모두에게 공개 (표시)
            // - 권한이 정의된 프로세스: 사용자에게 readable 권한이 있어야 표시
            if (!map || !map.mega_proc_list) {
                return {};
            }

            const isProcessAllowed = (procId: string): boolean => {
                // 권한이 정의되지 않은 프로세스는 공개
                if (!restrictedProcDefIds.has(procId)) {
                    return true;
                }
                // 권한이 정의된 프로세스는 사용자에게 접근 권한이 있어야 함
                return accessibleProcDefIds.has(procId);
            };

            const filteredMegaList = map.mega_proc_list
                .map((mega: any) => {
                    if (!mega) return null;

                    // mega 프로세스가 허용되는지 확인
                    const megaAllowed = isProcessAllowed(mega.id);

                    // major_proc_list 필터링
                    let filteredMajorList: any[] = [];
                    if (mega.major_proc_list) {
                        filteredMajorList = mega.major_proc_list
                            .map((major: any) => {
                                if (!major) return null;

                                // major 프로세스가 허용되는지 확인
                                const majorAllowed = megaAllowed || isProcessAllowed(major.id);

                                // sub_proc_list 필터링
                                let filteredSubList: any[] = [];
                                if (major.sub_proc_list) {
                                    filteredSubList = major.sub_proc_list.filter(
                                        (sub: any) => sub && (majorAllowed || isProcessAllowed(sub.id))
                                    );
                                }

                                // major가 허용되거나 허용된 sub가 있으면 포함
                                if (majorAllowed || filteredSubList.length > 0) {
                                    return {
                                        ...major,
                                        sub_proc_list: majorAllowed ? major.sub_proc_list : filteredSubList
                                    };
                                }
                                return null;
                            })
                            .filter((m: any) => m !== null);
                    }

                    // mega가 허용되거나 허용된 major가 있으면 포함
                    if (megaAllowed || filteredMajorList.length > 0) {
                        return {
                            ...mega,
                            major_proc_list: megaAllowed ? mega.major_proc_list : filteredMajorList
                        };
                    }
                    return null;
                })
                .filter((m: any) => m !== null);

            return {
                mega_proc_list: filteredMegaList
            };
        } catch (error) {
            console.error('[filterProcDefMap] 권한 필터링 오류:', error);
            return {};
        }
    }

    /**
     * proc_def_ids 구조에서 모든 프로세스 ID를 추출
     * @param procDefIds - 프로세스 정의 구조 (mega/major/sub 레벨)
     * @param idSet - ID를 저장할 Set
     */
    private extractProcDefIds(procDefIds: any, idSet: Set<string>): void {
        if (!procDefIds) return;

        // 현재 노드의 ID 추가
        if (procDefIds.id) {
            idSet.add(procDefIds.id);
        }

        // major_proc_list (mega 레벨)
        if (procDefIds.major_proc_list && Array.isArray(procDefIds.major_proc_list)) {
            for (const major of procDefIds.major_proc_list) {
                if (major && major.id) {
                    idSet.add(major.id);
                }
                // sub_proc_list
                if (major && major.sub_proc_list && Array.isArray(major.sub_proc_list)) {
                    for (const sub of major.sub_proc_list) {
                        if (sub && sub.id) {
                            idSet.add(sub.id);
                        }
                    }
                }
            }
        }

        // sub_proc_list (major 레벨 - major_proc_list 없이 바로 sub_proc_list가 있는 경우)
        if (procDefIds.sub_proc_list && Array.isArray(procDefIds.sub_proc_list)) {
            for (const sub of procDefIds.sub_proc_list) {
                if (sub && sub.id) {
                    idSet.add(sub.id);
                }
            }
        }
    }

    async mergeProcessMaps(oldValue: any, newValue: any) {
        if (!oldValue || !oldValue.mega_proc_list) {
            return newValue;
        } else {
            const existingMap = oldValue.mega_proc_list;
            const changes = newValue.mega_proc_list;
            const uid = localStorage.getItem('uid');

            for (const item of existingMap) {
                const change = changes.find((changeItem: any) => changeItem.id === item.id);
                if (change) {
                    const permission = await this.getUserPermissions({ user_id: uid, proc_def_id: item.id });
                    if (permission && permission.writable) {
                        // 개정 권한이 있는 경우 수정된 버전으로 권한 업데이트
                        const putObj = {
                            user_id: uid,
                            proc_def_id: item.id,
                            proc_def_ids: item
                        };
                        // await this.putUserPermission(putObj);
                        Object.assign(item, change);
                    } else {
                        // 권한이 없는 프로세스
                    }

                    Object.assign(item, change);
                } else {
                    const permission = await this.getUserPermissions({ user_id: uid, proc_def_id: item.id });
                    if (permission && permission.writable) {
                        const index = existingMap.indexOf(item);
                        if (index > -1) {
                            existingMap.splice(index, 1);
                        }
                    } else {
                        // 권한이 없는 프로세스
                    }
                }
            }

            // 편집 내용 중 새로 추가된 프로세스
            for (const item of changes) {
                const newProc = existingMap.find((existingItem: any) => existingItem.id === item.id);
                if (!newProc) {
                    const permission = await this.getUserPermissions({ user_id: uid, proc_def_id: item.id });
                    if (!permission) {
                        const putObj = {
                            user_id: uid,
                            proc_def_id: item.id,
                            proc_def_ids: item
                        };
                        // await this.putUserPermission(putObj);
                    }
                    existingMap.push(item);
                }
            }
            // console.log("변경된 프로세스 정의 체계도", existingMap);
            return {
                mega_proc_list: existingMap
            };
        }
    }

    async getDefinitionVersions(defId: string, options: any) {
        try {
            let list: any = [];
            defId = defId.toLowerCase();
            if (!options) {
                options = {
                    match: {
                        proc_def_id: defId
                    }
                };
            } else {
                if (!options.match) options.match = {};
                options.match.proc_def_id = defId;
            }
            list = await storage.list('proc_def_version', options);
            const procDefName = await storage.getString(`proc_def/${defId}`, { key: 'id', column: 'name' });
            if (procDefName) {
                list.forEach((item: any) => {
                    item.name = procDefName;
                });
            }
            return list;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }
    async versionUp(_version: string, _major: boolean, _makeProduction: boolean) {
        console.warn(`[ProcessGPT] versionUp은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async makeProduction(_version: string) {
        console.warn(`[ProcessGPT] makeProduction은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async getProduction() {
        console.warn(`[ProcessGPT] getProduction은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async getVersion(_version: string) {
        console.warn(`[ProcessGPT] getVersion은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async getDefinition(_defPath: string) {
        console.warn(`[ProcessGPT] getDefinition은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async renameOrMove(_definition: any, _requestPath: string) {
        console.warn(`[ProcessGPT] renameOrMove은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async createFolder(_newResource: any, _requestPath: string) {
        console.warn(`[ProcessGPT] createFolder은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async stop(_instanceId: string) {
        console.warn(`[ProcessGPT] stop은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async suspend(_instanceId: string) {
        console.warn(`[ProcessGPT] suspend은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async resume(_instanceId: string) {
        console.warn(`[ProcessGPT] resume은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async backToHere(_instanceId: string, _tracingTag: string) {
        console.warn(`[ProcessGPT] backToHere은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async advanceToActivity(
        _instanceId: string,
        _tracingTag: string,
        _body?: { payloadMapping?: Record<string, Record<string, any>>; maxAttempts?: number }
    ) {
        console.warn(`[ProcessGPT] advanceToActivity은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async startFromActivity(_instanceId: string, _tracingTag: string, _body?: { variables?: Record<string, any> }) {
        console.warn(`[ProcessGPT] startFromActivity은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async getProcessVariables(instanceId: string) {
        try {
            const varData: any = {};
            const instance: any = await this.getInstance(instanceId);
            if (instance && instance.variables_data && instance.variables_data.length > 0) {
                instance.variables_data.forEach((item: any) => {
                    if (item.key) {
                        varData[item.key] = item.value;
                    }
                });
            }
            return varData;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
        // throw new Error("Method not implemented.");
    }

    async getVariable(instId: string, varName: string) {
        try {
            let varData: any = null;
            const instance: any = await this.getInstance(instId);
            if (instance && instance.variables_data && instance.variables_data.length > 0) {
                instance.variables_data.forEach((item: any) => {
                    if (item.key === varName || item.name === varName) {
                        varData = item.value;
                    }
                });
            }
            return varData;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    // 저장 직전 정규화·fields_json 추출은 폼 편집기 테스트와 같은 함수를 쓰도록 utils/formHtml 에 있다.
    normalizeFormRowLayout(html: string): string {
        return normalizeFormRowLayout(html);
    }

    extractFields(html: string) {
        return extractFields(html);
    }

    async getVariableWithTaskId(instId: string, taskId: string, formDefId: string) {
        try {
            let varData: any = null;
            const workItem = await storage.getObject(`todolist/${taskId}`, { key: 'id' });
            if (workItem) {
                // const formId = workItem.tool.replace('formHandler:', '');
                if (formDefId) {
                    if (!workItem.output) workItem.output = {};

                    if (formDefId == 'user_input_text') {
                        if (!workItem.output[formDefId]) workItem.output[formDefId] = '';
                        varData = workItem.output;
                    } else {
                        if (!workItem.output[formDefId]) workItem.output[formDefId] = {};
                        varData = workItem.output[formDefId];
                    }
                }
            }

            if (varData) {
                let fields: any = [];
                const formObject: any = await storage.getObject(`form_def/${formDefId}`, { key: 'id' });
                if (formObject) {
                    fields = formObject.fields_json;
                } else {
                    const html = await storage.getString(`form_def/${formDefId}`, { key: 'id', column: 'html' });
                    fields = this.extractFields(html);
                }
                if (fields && fields.length > 0) {
                    fields.forEach((field: any) => {
                        if (field.type === 'row-layout') {
                            if (!varData[field.key]) {
                                varData[field.key] = field.is_multidata_mode ? [] : {};
                            }
                        } else if (!varData[field.key]) {
                            varData[field.key] = '';
                        }
                    });
                }
            }

            // if(formDefId == 'user_input_text') {
            //     if(!varData['user_input_text']) varData['user_input_text'] = varData;
            // }

            const result = {
                valueMap: varData
            };
            return result;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async setVariable(instanceId: string, varName: string, varValue: any) {
        try {
            const columnName: any = varName.toLowerCase().replace(/ /g, '_');
            const putObj: any = {
                proc_inst_id: instanceId,
                variables_data: {
                    [columnName]: varValue
                }
            };

            await storage.putObject('bpm_proc_inst', putObj);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async setVariableWithTaskId(instId: string, taskId: string, varName: string, varValue: any) {
        try {
            if (!varName) {
                console.log('varName is null');
                return;
            }

            if (varValue.valueMap) {
                varValue = varValue.valueMap;
            }

            if (varValue._type) {
                delete varValue._type;
            }

            const workItem = await storage.getObject(`todolist/${taskId}`, { key: 'id' });
            if (workItem) {
                if (varName == 'user_input_text') {
                    if (!workItem.output) workItem.output = {};
                    if (!workItem.output[varName]) workItem.output[varName] = '';
                    workItem.output[varName] = varValue[varName];
                } else {
                    if (workItem.adhoc && !workItem.tool) workItem.tool = 'formHandler:defaultform';
                    const formId = workItem.tool.replace('formHandler:', '');
                    if (formId) {
                        if (!workItem.output) workItem.output = {};
                        if (!workItem.output[formId]) workItem.output[formId] = {};
                        workItem.output[formId] = varValue;
                    }
                }
            }
            await storage.putObject('todolist', workItem);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getRoleMapping(_instId: string, _roleName: string) {
        console.warn(`[ProcessGPT] getRoleMapping은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async setRoleMapping(_instanceId: string, _roleName: string, _roleMapping: any) {
        console.warn(`[ProcessGPT] setRoleMapping은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async signal(_instanceId: string, _signal: string) {
        console.warn(`[ProcessGPT] signal은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async serviceMessage(_requestPath: string) {
        console.warn(`[ProcessGPT] serviceMessage은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async postMessage(_instanceId: string, _message: any) {
        console.warn(`[ProcessGPT] postMessage은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async getInProgressList(options?: any) {
        const completedOptions = { ...options, status: 'IN_PROGRESS' };
        return this.getWorkList(completedOptions);
    }

    async getCompletedList(options?: any) {
        const completedOptions = { ...options, status: 'DONE' };
        return this.getWorkList(completedOptions);
    }

    async getPendingList(options?: any) {
        const completedOptions = { ...options, status: 'PENDING' };
        return this.getWorkList(completedOptions);
    }

    async getAllWorkListByInstId(instId: number) {
        const byInstId = await this.getWorkListByInstId(instId);
        const byRootInstId = await this.getWorkListByRootInstId(instId);
        const seen = new Set(byInstId.map((item: any) => item.taskId));
        const merged = [...byInstId];
        for (const item of byRootInstId) {
            if (!seen.has(item.taskId)) {
                merged.push(item);
                seen.add(item.taskId);
            }
        }
        return merged;
    }

    async putWorkItemComplete(taskId: string, inputData: any) {
        try {
            const me = this;
            if (window.$jms) return;

            const workItem = await storage.getObject(`todolist/${taskId}`, { key: 'id' });
            let answer = '';

            if (inputData['user_input_text'] && inputData['user_input_text'] != '') {
                answer = inputData['user_input_text'];
                const newMessage = {
                    name: localStorage.getItem('userName'),
                    role: 'user',
                    email: localStorage.getItem('email'),
                    image: '',
                    content: inputData['user_input_text'],
                    timeStamp: new Date().toISOString()
                };
                me.updateInstanceChat(workItem.proc_inst_id, newMessage);
            }

            // 입력 폼이 없는 업무(승인만 하는 단계 등)는 tool 이 비어 있다. 실데이터에도
            // 흔하다. 여기서 옵셔널 체이닝 없이 부르면 완료 요청이 통째로 실패한다.
            const formId =
                inputData.formId || inputData.tool?.replace('formHandler:', '') || workItem.tool?.replace('formHandler:', '') || null;
            const formValues = {};
            if (formId && inputData.parameterValues) {
                formValues[formId] = inputData.parameterValues;
            }

            const input = {
                answer: answer,
                form_values: formValues,
                process_instance_id: workItem.proc_inst_id,
                process_definition_id: workItem.proc_def_id,
                activity_id: workItem.activity_id,
                chat_room_id: workItem.proc_inst_id,
                task_id: workItem.id,
                // complete 호출 시에도 todolist 버전 정보를 함께 전달
                version_tag: (workItem as any).version_tag || null,
                version: (workItem as any).version || null
            };

            // Task 실행 속성은 DB 트리거(todolist INSERT/UPDATE)에서 자동 처리됨
            const result = await me.executeInstance(input);
            // 인계받은 할 일이면 그 방 작업 상태를 커밋한다.
            if (workItem?.adhoc) await me.commitReceivedTaskState(taskId);

            return result;
        } catch (error) {
            return error;
        }
    }

    async updateInstanceChat(instanceId: string, newMessage: any, threadId: string = null, msgId?: string) {
        try {
            const uuid = msgId || this.uuid();
            const putObj = {
                id: instanceId,
                uuid: uuid,
                messages: newMessage,
                thread_id: threadId || null
            };
            await storage.putObject('chats', putObj);
        } catch (e) {
            //@ts-ignore
            throw new Error(e.message);
        }
    }

    async fetchInstances(callback: (payload: any) => void) {
        try {
            const subscription = await storage.watch('bpm_proc_inst', 'bpm_proc_inst', (payload) => {
                if (payload && payload.new && payload.eventType) {
                    const instance = payload.new;
                    if (callback) {
                        callback(this.returnInstanceObject(instance));
                    }
                }
            });

            return subscription;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async fetchInstanceListByStatus(status: string): Promise<any[]> {
        const me = this;
        const list = await storage.list('bpm_proc_inst', withTenantMatch({ match: { status: status } }));
        const email = window.localStorage.getItem('email');
        const filteredData = list.filter((item: any) => item.participants.includes(email));

        if (filteredData && filteredData.length > 0) {
            return filteredData.map((item: any) => {
                return me.returnInstanceObject(item);
            });
        }
        return [];
    }

    async getInstanceList(options?: any) {
        try {
            const me = this;
            if (!options) {
                // 기본 정렬
                options = {
                    orderBy: 'start_date',
                    sort: 'desc',
                    secondaryOrderBy: 'proc_inst_id',
                    secondarySort: 'asc'
                };
            }

            const lists = await storage.list('bpm_proc_inst', withTenantMatch(options));
            if (lists && lists.length > 0) {
                return lists
                    .filter((item: any) => !item.parent_proc_inst_id)
                    .map((item: any) => {
                        return me.returnInstanceObject(item);
                    });
            }
            return [];
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getInstanceListByStatus(status: string[], options?: any) {
        try {
            const me = this;
            if (!options) options = {};
            if (!status) return [];
            if (status.includes('*')) status = ['NEW', 'RUNNING', 'COMPLETED'];
            const uid = window.localStorage.getItem('uid');
            const filter = {
                inArray: {
                    column: 'status',
                    values: status
                },
                matchArray: {
                    column: 'participants',
                    values: [uid]
                },
                orderBy: 'start_date',
                sort: 'desc',
                secondaryOrderBy: 'proc_inst_id',
                secondarySort: 'asc',
                range: null,
                like: null
            };

            if (options) {
                Object.keys(options).forEach((key) => {
                    filter[key] = options[key];
                });
            }
            // 관리자 전체 조회: 참여자 필터 제거 (테넌트 내 모든 인스턴스)
            if ((filter as any).allParticipants) {
                delete (filter as any).allParticipants;
                delete (filter as any).matchArray;
            }
            return await me.getInstanceList(filter);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async watchInstanceList(callback: (payload: any) => void, options?: any) {
        try {
            if (!options) options = {};
            const statusFilter = options.status || [];
            if (statusFilter.includes('*')) {
                options.status = ['NEW', 'RUNNING', 'DONE', 'COMPLETED', 'PENDING', 'IN_PROGRESS'];
            }
            const uid = window.localStorage.getItem('uid');

            return await storage._watch(
                {
                    channel: `instance-${uid}-${Date.now()}`,
                    table: 'bpm_proc_inst'
                },
                (payload) => {
                    if (statusFilter.length > 0) {
                        const newStatus = payload.new?.status;
                        const oldStatus = payload.old?.status;
                        if (!statusFilter.includes(newStatus) && !statusFilter.includes(oldStatus)) {
                            return;
                        }
                    }

                    if (payload.eventType === 'DELETE') {
                        callback(payload);
                    } else {
                        if (payload.new?.participants?.includes(uid)) {
                            callback(payload);
                        } else if (payload.old?.participants?.includes(uid)) {
                            callback(payload);
                        }
                    }
                }
            );
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async watchInstance(instanceId: string, callback: (instance: any, payload: any) => void) {
        try {
            if (!instanceId) return null;

            return await storage._watch(
                {
                    channel: `instance-${instanceId}-${Date.now()}`,
                    table: 'bpm_proc_inst',
                    filter: `proc_inst_id=eq.${instanceId}`
                },
                (payload) => {
                    const row = payload.new || payload.old;
                    callback(row ? this.returnInstanceObject(row) : null, payload);
                }
            );
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async watchWorkList(callback: (payload: any) => void, options?: any) {
        try {
            let filter = options?.filter;
            if (!filter && options?.rootInstId) {
                filter = `root_proc_inst_id=eq.${options.rootInstId}`;
            }
            if (!filter && options?.instId) {
                filter = `proc_inst_id=eq.${options.instId}`;
            }
            return await storage._watch(
                {
                    channel: options?.channel || `workitem-${Date.now()}-${Math.random().toString(36).slice(2)}`,
                    table: 'todolist',
                    ...(filter ? { filter } : {})
                },
                (payload) => {
                    callback(payload);
                }
            );
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getInstanceListByRole(roles: string) {
        // return this.getInstanceList();
        return this.getInstanceListByStatus(['NEW', 'RUNNING']);
    }

    async getInstanceListByGroup(group: string) {
        return null;
    }

    async getCompleteInstanceList(filter) {
        try {
            return this.getInstanceListByStatus(['COMPLETED']);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getWorkListByInstId(instId: number) {
        try {
            const list = await storage.list('todolist', withTenantMatch({ match: { proc_inst_id: instId } }));
            const worklist: any[] = list
                .filter((item: any) => !((!item.tool || item.tool === '') && item.description === 'start event'))
                .map((item: any) => {
                    return this.returnWorkItemObject(item);
                });
            return worklist;
        } catch (e) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getWorkListByRootInstId(rootInstId: number) {
        try {
            const list = await storage.list('todolist', withTenantMatch({ match: { root_proc_inst_id: rootInstId } }));
            const worklist: any[] = list
                .filter((item: any) => !((!item.tool || item.tool === '') && item.description === 'start event'))
                .map((item: any) => {
                    return this.returnWorkItemObject(item);
                });
            return worklist;
        } catch (e) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getFilteredInstanceList(filters: object, page: number) {
        //TODO: 인스턴스 목록 관리자 페이지 필터 결과
        return null;
    }

    async getCompletedTaskId(instId: string) {
        // instance/{instanceId}/completed
        //TODO: 현재 완료된 태스크 ID 가져오기

        return null;
    }

    async getActivitiesStatus(instId: string, executionScope = '0') {
        // instance/{instanceId}/completed
        //TODO: 현재 프로세스 진행상태 추가
        try {
            // 서브프로세스(특히 ad-hoc) 내부의 자식 액티비티는 proc_inst_id가 메인 인스턴스가 아니라
            // 별도의 자식 인스턴스로 저장되고, root_proc_inst_id만 메인 인스턴스와 같다. proc_inst_id
            // 단일 매치만 하면 서브프로세스 내부 노드의 상태가 통째로 빠지므로 root_proc_inst_id도 함께 조회한다.
            const { data, error } = await window.$supabase
                .from('todolist')
                .select('*')
                .or(`proc_inst_id.eq.${instId},root_proc_inst_id.eq.${instId}`);
            if (error) throw error;
            const list = data || [];
            const result: any = {};
            const procDefId = list.find((item: any) => item?.proc_def_id)?.proc_def_id;
            const callActivityIds = await this.getCallActivityIdsForDefinition(procDefId);

            // activity_id별로 그룹화하고 rework_count가 큰 순서로 정렬
            const groupedByActivity = list.reduce((acc: any, item: any) => {
                if (!acc[item.activity_id]) {
                    acc[item.activity_id] = [];
                }
                acc[item.activity_id].push(item);
                return acc;
            }, {});

            // 각 activity_id별로 rework_count가 가장 큰 아이템을 선택
            Object.keys(groupedByActivity).forEach((activityId) => {
                const items = groupedByActivity[activityId];
                // rework_count가 큰 순서로 정렬 (내림차순)
                const sortedItems = items.sort((a: any, b: any) => (b.rework_count || 0) - (a.rework_count || 0));
                const selectedItem = sortedItems[0]; // 가장 큰 rework_count를 가진 아이템
                const isCallActivity = callActivityIds.has(selectedItem.activity_id);

                if (selectedItem.status == 'DONE') {
                    result[selectedItem.activity_id] = 'Completed';
                } else if (selectedItem.status == 'IN_PROGRESS' || selectedItem.status == 'SUBMITTED') {
                    result[selectedItem.activity_id] = 'Running';
                } else if (selectedItem.status == 'PENDING') {
                    result[selectedItem.activity_id] = isCallActivity ? 'Running' : 'Pending';
                } else if (selectedItem.status == 'TODO') {
                    result[selectedItem.activity_id] = 'New';
                } else if (selectedItem.status == 'CANCELLED') {
                    result[selectedItem.activity_id] = 'Cancelled';
                }
            });

            return result;
        } catch (e) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    // 다이어그램에서 완료된 노드를 더블클릭했을 때(process-feedback-whole-definition-review) 그 노드에
    // 해당하는 workitem을 찾기 위한 조회. rework_count가 가장 큰(가장 최근 재수행된) 것을 우선한다.
    async getWorkItemByActivity(instId: string, activityId: string) {
        try {
            // getActivitiesStatus와 동일한 이유로 root_proc_inst_id도 함께 조회해야
            // 서브프로세스(특히 ad-hoc) 내부 액티비티의 workitem을 찾을 수 있다.
            const { data, error } = await window.$supabase
                .from('todolist')
                .select('*')
                .or(`proc_inst_id.eq.${instId},root_proc_inst_id.eq.${instId}`)
                .eq('activity_id', activityId);
            if (error) throw error;
            if (!data || data.length === 0) return null;
            const sorted = [...data].sort((a: any, b: any) => (b.rework_count || 0) - (a.rework_count || 0));
            return this.convertKeysToCamelCase(sorted[0]);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    private async getCallActivityIdsForDefinition(procDefId?: string): Promise<Set<string>> {
        if (!procDefId) return new Set();

        try {
            const procDef = await storage.getObject('proc_def', {
                match: { id: procDefId }
            });
            const rawDefinition = procDef?.definition;
            const definition = typeof rawDefinition === 'string' ? JSON.parse(rawDefinition) : rawDefinition;
            const activities = Array.isArray(definition?.activities) ? definition.activities : [];
            return new Set(
                activities
                    .filter((activity: any) => String(activity?.type || '').toLowerCase() === 'callactivity')
                    .map((activity: any) => activity?.id)
                    .filter(Boolean)
            );
        } catch (error) {
            console.warn('[ProcessGPTBackend] Failed to resolve CallActivity ids for activity status.', error);
            return new Set();
        }
    }

    async getEventList(instanceId: string) {
        try {
            return null;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async fetchEventList(options?: any) {
        try {
            const response = await storage.list('events', options);
            return response;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async fireMessage(_instanceId: string, _event: any) {
        console.warn(`[ProcessGPT] fireMessage은 ProcessGPT 모드에서 지원되지 않습니다.`);
        return null as any;
    }

    async dryRun(isSimulate: string, command: object) {
        try {
            return null;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async startAndComplete(command: object, isSimulate: string) {
        try {
            return null;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async putSystem(system: any) {
        try {
            return null;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async deleteSystem(system: any) {
        try {
            return null;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getSystemList() {
        try {
            return [];
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getSystem(systemId: string) {
        try {
            return {};
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    // 외부 API 헬스 상태 목록 조회 (테넌트별 우선 → default → 전체 순으로 폴백)
    async getExternalApiHealthList() {
        try {
            const tenantId = (window as any).$tenantName || 'default';
            const allRows = await storage.list('external_api_health');
            if (!Array.isArray(allRows)) {
                return [];
            }

            const tenantRows = allRows.filter((row: any) => row.tenant_id === tenantId);
            if (tenantRows.length > 0) {
                return tenantRows;
            }

            const defaultRows = allRows.filter((row: any) => row.tenant_id === 'default');
            if (defaultRows.length > 0) {
                return defaultRows;
            }

            return allRows;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    // 외부 API 수동 동기화 요청 (해당 id 행의 last_manual_sync_requested_at 갱신)
    async requestExternalApiManualSync(id: string) {
        try {
            return await storage.putObject(
                'external_api_health',
                {
                    id,
                    last_manual_sync_requested_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                },
                { onConflict: 'id' }
            );
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async validate(xml: string) {
        try {
            // BPMN XML 유효성 검사 실행
            const i18nFunc = window.$i18n?.global?.t;
            return runValidation(xml, i18nFunc);
        } catch (error) {
            console.warn('BPMN validation error:', error);
            //@ts-ignore
            return {};
        }
    }

    async getCurrentWorkItemByCorrKey(corrKey: number) {
        try {
            return null;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async putInstance(instId: string, instItem: any) {
        try {
            return await storage.putObject('bpm_proc_inst', {
                proc_inst_id: instId || this.uuid(),
                proc_def_id: instItem.procDefId,
                proc_def_version: instItem.procDefVersion,
                proc_inst_name: instItem.name,
                current_activity_ids: instItem.currentActivityIds || [],
                participants: instItem.participants || [],
                role_bindings: instItem.roleBindings || [],
                variables_data: instItem.variablesData || [],
                status: instItem.status,
                tenant_id: instItem.tenantId || window.$tenantName,
                start_date: instItem.startDate,
                end_date: instItem.endDate,
                due_date: instItem.dueDate,
                project_id: instItem.projectId
            });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getDeletedInstances() {
        try {
            return await storage.list('bpm_proc_inst', withTenantMatch({ match: { is_deleted: true } }));
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async deleteInstance(instId: string) {
        try {
            await Promise.all([
                await storage.putObject('bpm_proc_inst', { proc_inst_id: instId, is_deleted: true, deleted_at: new Date().toISOString() })
                // await storage.delete('bpm_proc_inst', { match: { proc_inst_id: instId } }),
                // await storage.delete('todolist', { match: { proc_inst_id: instId } }),
                // await storage.delete('chats', { match: { id: instId } })
            ]);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async restoreInstance(instId: string) {
        try {
            await storage.putObject('bpm_proc_inst', { proc_inst_id: instId, is_deleted: false, deleted_at: null });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async bindRole(roles: any, defId?: string) {
        try {
            let result: any = null;
            await axios
                .post(`/completion/role-binding`, {
                    input: {
                        roles: roles,
                        uuid: localStorage.getItem('uid'),
                        proc_def_id: defId || null
                    }
                })
                .then((res) => {
                    if (res.data) {
                        const data = JSON.parse(res.data);
                        result = data.roleBindings;
                    }
                })
                .catch((error) => {
                    return null;
                });
            return result;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async watchChats(callback: (payload: any) => void, options: any = {}) {
        try {
            const channel = options?.channel || `chats-${Date.now()}-${Math.random().toString(16).slice(2)}`;
            return await storage._watch(
                {
                    channel,
                    table: 'chats',
                    filter: options?.filter || null
                },
                (payload) => {
                    callback(payload);
                }
            );
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async watchChatRooms(callback: (payload: any) => void, options: any = {}) {
        try {
            const channel = options?.channel || `chat-rooms-${Date.now()}-${Math.random().toString(16).slice(2)}`;
            const tenantId = getTenantId();
            const filter = options?.filter || (tenantId ? `tenant_id=eq.${tenantId}` : null);
            return await storage._watch(
                {
                    channel,
                    table: 'chat_rooms',
                    filter
                },
                (payload) => {
                    callback(payload);
                }
            );
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async watchTenantSkills(callback: (payload: any) => void, options: any = {}) {
        try {
            const channel = options?.channel || `tenant-skills-${Date.now()}-${Math.random().toString(16).slice(2)}`;
            return await storage._watch(
                {
                    channel,
                    table: 'tenant_skills',
                    filter: options?.filter || null
                },
                (payload) => {
                    callback(payload);
                }
            );
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async watchNotifications(callback: (payload: any) => void) {
        try {
            return await storage._watch(
                {
                    channel: 'notifications',
                    table: 'notifications'
                },
                (payload) => {
                    callback(payload);
                }
            );
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async fetchNotifications() {
        try {
            let notifications: any[] = [];
            const userId = localStorage.getItem('email');
            const userUuid = (() => {
                try {
                    return JSON.parse(localStorage.getItem('sb-127-auth-token') || '{}')?.user?.id;
                } catch {
                    return null;
                }
            })();
            const userIds = [userId, ...(userUuid && userUuid !== userId ? [userUuid] : [])].filter(Boolean);
            const options: any = {
                size: 50,
                orderBy: 'time_stamp',
                sort: 'desc',
                match: { is_checked: false },
                inArray: { column: 'user_id', values: userIds }
            };
            const list = await storage.list('notifications', options);
            if (list.length > 0) {
                notifications = Object.values(
                    list.reduce((acc: any, item: any) => {
                        const timeStamp = formatDistanceToNowStrict(new Date(item.time_stamp), {
                            addSuffix: false
                        });
                        item.timeStamp = timeStamp;
                        if (!acc[item.url]) {
                            item.count = 1;
                            acc[item.url] = item;
                        } else if (new Date(item.time_stamp) > new Date(acc[item.url].time_stamp)) {
                            item.count = acc[item.url].count + 1;
                            acc[item.url] = item;
                        } else {
                            acc[item.url].count += 1;
                        }
                        return acc;
                    }, {})
                );
            }

            notifications = notifications.filter((item: any) => !item.is_checked);
            return notifications;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async setNotifications(value: any) {
        try {
            const userId = value.user_id ?? localStorage.getItem('email');
            // 같은 채팅방(url)의 미확인 알림을 DB에서 모두 조회하여 한 번에 읽음 처리
            if (value.url && userId) {
                const list = await storage.list('notifications', {
                    match: { url: value.url, user_id: userId, is_checked: false }
                });
                await Promise.all(list.map((item: any) => storage.putObject('notifications', { id: item.id, is_checked: true })));
                return;
            }
            // url 없으면 클릭한 항목만 읽음 처리
            const putObj = { id: value.id, is_checked: true };
            await storage.putObject('notifications', putObj);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    private async sendNotification(params: {
        userId: string;
        type: string;
        title: string;
        description?: string;
        url?: string;
        fromUserId?: string;
    }): Promise<void> {
        try {
            await storage.putObject('notifications', {
                id: this.uuid(),
                user_id: params.userId,
                type: params.type,
                title: params.title,
                description: params.description || null,
                url: params.url || null,
                is_checked: false,
                time_stamp: new Date().toISOString(),
                from_user_id: params.fromUserId || null
            });
        } catch (e) {
            console.warn('[sendNotification] 알림 발송 실패:', e);
        }
    }

    async getResourceOwner(resourceType: 'skill' | 'bpmn' | 'dmn', resourceId: string): Promise<string | null> {
        try {
            if (resourceType === 'skill') return await this.getSkillOwner(resourceId);
            const row: any = await storage.getObject('proc_def', {
                match: { id: resourceId, tenant_id: window.$tenantName }
            });
            return row?.owner ?? null;
        } catch {
            return null;
        }
    }

    private getResourcePrUrl(resourceType: string, resourceId: string): string {
        if (resourceType === 'skill') return `/skills/${resourceId}`;
        if (resourceType === 'dmn') return `/dmn/${resourceId}`;
        return `/definitions/${resourceId}`;
    }

    async search(keyword: string, callback?: (results: any[]) => void) {
        try {
            let results: any[] = [];

            const dbPromise = storage.search ? storage.search(keyword) : Promise.resolve([]);
            const vectorPromise = this.searchVector(keyword);
            const agentPromise = this.searchAgents(keyword);

            results.push({
                type: 'loading',
                header: '유사한 결과 검색 중...',
                list: []
            });

            const dbResult = await dbPromise;
            results = [...results, ...dbResult];

            const agentResult = await agentPromise;
            if (agentResult) {
                results.push(agentResult);
            }

            if (callback) {
                callback(results);
            }

            vectorPromise
                .then(async (vectorResult) => {
                    if (vectorResult && vectorResult.length > 0) {
                        // 예전에는 proc_def 를 전량(definition·bpmn 본문 포함) 받아 와서
                        // 클라이언트에서 vectorResult 로 걸렀다. 운영 테넌트에서 이 한 번의
                        // 호출이 11.7초를 먹었다. 이미 대상 id 를 알고 있으므로 서버에서
                        // in 필터로 좁히고, 화면에 쓰는 컬럼만 가져온다.
                        const procDefs = await storage.list('proc_def', {
                            match: { isdeleted: false },
                            inArray: { column: 'id', values: vectorResult },
                            key: 'id,name,bpmn'
                        });
                        let list = procDefs;
                        list = list.map((item: any) => {
                            return {
                                title: item.name,
                                href: `/definitions/${item.id}`,
                                matches: [item.bpmn]
                            };
                        });
                        if (list.length > 0) {
                            const loadingIndex = results.findIndex((item) => item.type === 'loading');
                            if (loadingIndex !== -1) {
                                results.splice(loadingIndex, 1, {
                                    type: 'similar-definition',
                                    header: '유사한 프로세스 정의',
                                    list: list
                                });
                            }
                        }
                    }
                    const newResults = results.filter((item: any) => item.type !== 'loading');
                    if (callback) {
                        callback(newResults);
                    }
                })
                .catch((error) => {
                    console.error('Vector search error:', error);
                    const newResults = results.filter((item: any) => item.type !== 'loading');
                    if (callback) {
                        callback(newResults);
                    }
                });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async searchVector(keyword: string) {
        try {
            const list = [];
            const response = await axios.post('/completion/process-search', {
                query: keyword
            });
            let vectorResult = response.data;
            if (vectorResult && vectorResult.length > 0) {
                vectorResult = vectorResult.map((item: any) => {
                    const matchingColumns = item.page_content.split(': ');
                    const content = JSON.parse(matchingColumns[1]);
                    return content.processDefinitionId;
                });
            }

            const uniqueList = vectorResult.filter((item, index, self) => {
                if (item) {
                    return index === self.findIndex((t) => t === item);
                }
            });
            return uniqueList;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async searchAgents(keyword: string) {
        try {
            const agentList = await this.getAgentList();
            const lowerKeyword = keyword.toLowerCase();

            const filteredAgents = agentList.filter((agent: any) => {
                const name = agent.username || agent.name || '';
                const role = agent.role || '';
                return name.toLowerCase().includes(lowerKeyword) || role.toLowerCase().includes(lowerKeyword);
            });

            if (filteredAgents.length > 0) {
                return {
                    type: 'agent',
                    header: 'headerMenu.agent',
                    list: filteredAgents.map((agent: any) => ({
                        title: agent.username || agent.name,
                        href: `/agent-chat/${agent.id}`,
                        matches: [agent.role || ''],
                        img: agent.profile || agent.img
                    }))
                };
            }

            return null;
        } catch (error) {
            console.error('Agent search error:', error);
            return null;
        }
    }

    async getDeletedTenants() {
        try {
            const tenants = await storage.list('tenants', {
                match: {
                    is_deleted: true
                }
            });
            return tenants;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getUserAllTenants() {
        try {
            const uid: string = localStorage.getItem('uid') || '';
            const options = {
                orderBy: 'username',
                sort: 'asc',
                match: {
                    id: uid
                }
            };
            const users = await storage.list('users', options);
            return users;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getUserList(options: any) {
        try {
            if (!options) options = {};

            const filter = {
                orderBy: 'username',
                sort: 'asc',
                match: {
                    tenant_id: window.$tenantName
                }
            };

            if (options) {
                Object.keys(options).forEach((key) => {
                    filter[key] = options[key];
                });
                return await dedupe(`users:${JSON.stringify(filter)}`, () => storage.list('users', filter));
            }

            const defaultSetting = useDefaultSetting();
            const defaultAgents = defaultSetting.getAgentList;
            const users = await dedupe(`users:${JSON.stringify(filter)}`, () => storage.list('users', filter));

            return [...defaultAgents, ...users];
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * 화면 **표시용** 사용자 목록. `getUserList()` 와 결과 모양은 같고, 조회
     * 대상만 `users` → `public.users_masked` 로 바뀐다
     * (`supabase/migrations/20260911_pii_masking.sql`).
     *
     * 뷰는 admin 이상·본인 행·에이전트 행에는 원본 이메일을, 그 밖에는
     * `ab***@domain.com` 을 돌려준다. `security_invoker = true` 라 기반 테이블의
     * RLS 도 그대로 적용된다.
     *
     * **쓰면 안 되는 곳**: 이메일을 값(identifier)으로 쓰는 경로.
     * 담당자·owner 선택(`item-value="email"`), 채팅 참가자 매칭, 알림 발송 대상,
     * 위임 대상 검색 등은 마스킹된 값을 저장하면 기능이 조용히 깨진다.
     * 그런 곳은 계속 `getUserList()` 를 쓴다.
     *
     * 비 PAL 모드에서는 기존 동작을 그대로 둔다(레포 규칙: 변경은 PAL 전용).
     */
    async getMaskedUserList(options: any) {
        if (!(window as any).$pal) {
            return await this.getUserList(options);
        }

        try {
            if (!options) options = {};

            const filter = {
                orderBy: 'username',
                sort: 'asc',
                match: {
                    tenant_id: window.$tenantName
                }
            };

            Object.keys(options).forEach((key) => {
                filter[key] = options[key];
            });

            return await dedupe(`users_masked:${JSON.stringify(filter)}`, () => storage.list('users_masked', filter));
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getGroupList() {
        try {
            const options = {
                match: {
                    key: 'organization'
                }
            };
            const result = await storage.getObject('configuration', options);
            const value = result.value;
            if (value && value.chart && value.chart.children) {
                return value.chart.children;
            } else {
                return [];
            }
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getAgentList() {
        try {
            const list = await storage.list('users', { match: { is_agent: true, tenant_id: window.$tenantName } });
            // 임시저장(draft, is_draft=true) 에이전트는 목록에서 제외(기존 null/false 는 유지).
            const visible = (list || []).filter((a: any) => a && a.is_draft !== true);
            const defaultSetting = useDefaultSetting();
            const defaultAgents = defaultSetting.getAgentList;
            return [...defaultAgents, ...visible];
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getAgent(agentId: string) {
        try {
            const options = {
                match: {
                    id: agentId,
                    is_agent: true
                }
            };
            const agent = await storage.getObject('users', options);
            return agent;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /** 임시저장(draft) 에이전트를 정식 등록으로 승격(is_draft=false) — 목록에 노출. */
    async promoteDraftAgent(agentId: string) {
        const id = String(agentId || '').trim();
        if (!id) return;
        await storage.putObject('users', { id, tenant_id: window.$tenantName, is_draft: false }, { onConflict: 'id,tenant_id' });
    }

    async putAgent(newAgent: any) {
        try {
            const isGs = window.$gs;
            const hasSkills = Object.prototype.hasOwnProperty.call(newAgent, 'skills');
            const skillsArray =
                typeof newAgent.skills === 'string'
                    ? newAgent.skills
                        .split(',')
                        .map((s: string) => s.trim())
                        .filter((s: string) => s.length > 0)
                    : Array.isArray(newAgent.skills)
                        ? newAgent.skills.map((s: any) => String(s).trim()).filter((s: string) => s.length > 0)
                        : [];
            const putObj: any = {
                id: newAgent.id,
                username: newAgent.name,
                // users.email 이 NOT NULL 인 스키마에서 신규 에이전트 insert 가 400 나는 것을 방지.
                ...(newAgent.email ? { email: newAgent.email } : {}),
                role: newAgent.role,
                goal: newAgent.goal,
                persona: newAgent.persona,
                endpoint: newAgent.endpoint,
                description: newAgent.description,
                tools: newAgent.tools,
                tool_filters: newAgent.tool_filters ?? null,
                profile: newAgent.img,
                ...(hasSkills ? { skills: skillsArray.join(',') } : {}),
                model: newAgent.model,
                tenant_id: window.$tenantName,
                is_agent: newAgent.isAgent,
                agent_type: newAgent.type,
                alias: newAgent.alias,
                // 임시저장(draft) 플래그 — true 면 에이전트 목록에서 숨기고, 저장 시 false 로 승격.
                ...(Object.prototype.hasOwnProperty.call(newAgent, 'is_draft') ? { is_draft: !!newAgent.is_draft } : {}),
                ...(isGs ? {} : { tool_priority: newAgent.tool_priority ?? null })
            };

            await storage.putObject('users', putObj);

            if (!isGs && putObj.id && hasSkills) {
                try {
                    await this.replaceAgentSkills({
                        userId: putObj.id,
                        skills: skillsArray,
                        tenantId: putObj.tenant_id || window.$tenantName
                    });
                } catch (syncError) {
                    console.error('[ProcessGPTBackend] replaceAgentSkills error:', syncError);
                }
            }
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async deleteAgent(agentId: string) {
        try {
            await storage.delete('users', { match: { id: agentId } });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    // agent_skills
    /**
     * agent_skills 조회 (tenant_id 기본 적용)
     */
    async getAgentSkills(options?: {
        tenantId?: string;
        userId?: string;
        skillName?: string;
        orderBy?: string;
        sort?: 'asc' | 'desc';
    }): Promise<any[]> {
        try {
            const tenantId = options?.tenantId || window.$tenantName;
            const match: any = { tenant_id: tenantId };
            if (options?.userId) match.user_id = options.userId;
            if (options?.skillName) match.skill_name = options.skillName;

            const result = await storage.list('agent_skills', {
                match,
                ...(options?.orderBy ? { orderBy: options.orderBy } : {}),
                ...(options?.sort ? { sort: options.sort } : {})
            });
            return Array.isArray(result) ? result : result || [];
        } catch (error) {
            console.error('[ProcessGPTBackend] getAgentSkills error:', error);
            return [];
        }
    }

    /**
     * 특정 스킬을 사용하는 agent_skills 행 조회
     */
    async getAgentSkillsBySkill(skillName: string, tenantId?: string): Promise<any[]> {
        return await this.getAgentSkills({
            tenantId: tenantId || window.$tenantName,
            skillName,
            orderBy: 'created_at',
            sort: 'desc'
        });
    }

    /**
     * 특정 에이전트(user_id)의 스킬 목록(agent_skills 기준)
     */
    async getAgentSkillsByUser(userId: string, tenantId?: string): Promise<any[]> {
        return await this.getAgentSkills({
            tenantId: tenantId || window.$tenantName,
            userId,
            orderBy: 'created_at',
            sort: 'desc'
        });
    }

    /**
     * agent_skills 단건 upsert (user_id, tenant_id, skill_name 기준)
     */
    async upsertAgentSkill(params: { userId: string; skillName: string; tenantId?: string }): Promise<any> {
        try {
            const tenantId = params.tenantId || window.$tenantName;
            const row: any = {
                user_id: params.userId,
                tenant_id: tenantId,
                skill_name: params.skillName,
                created_at: new Date().toISOString()
            };
            // onConflict 지원(다른 테이블에서도 사용 중) — 없더라도 storage 구현에 따라 무시될 수 있음
            return await storage.putObject('agent_skills', row, { onConflict: 'user_id,tenant_id,skill_name' });
        } catch (error) {
            console.error('[ProcessGPTBackend] upsertAgentSkill error:', error);
            throw error;
        }
    }

    /**
     * 에이전트의 스킬을 agent_skills 기준으로 "덮어쓰기" 동기화
     * - 기존 user_id/tenant_id 매핑 전부 삭제 후
     * - 전달된 skills를 upsert
     */
    async replaceAgentSkills(params: { userId: string; skills: string[]; tenantId?: string }): Promise<void> {
        const tenantId = params.tenantId || window.$tenantName;
        const skills = Array.isArray(params.skills) ? params.skills : [];
        const normalized = skills.map((s) => String(s).trim()).filter(Boolean);

        try {
            await storage.delete('agent_skills', { match: { user_id: params.userId, tenant_id: tenantId } });
            for (const skillName of normalized) {
                await this.upsertAgentSkill({ userId: params.userId, tenantId, skillName });
            }
        } catch (error) {
            console.error('[ProcessGPTBackend] replaceAgentSkills error:', error);
            throw error;
        }
    }

    /**
     * agent_skills 단건 삭제
     */
    async deleteAgentSkill(params: { userId: string; skillName: string; tenantId?: string }): Promise<void> {
        try {
            const tenantId = params.tenantId || window.$tenantName;
            await storage.delete('agent_skills', {
                match: {
                    user_id: params.userId,
                    tenant_id: tenantId,
                    skill_name: params.skillName
                }
            });
        } catch (error) {
            console.error('[ProcessGPTBackend] deleteAgentSkill error:', error);
            throw error;
        }
    }

    /**
     * 특정 스킬에 대한 agent_skills 매핑 전체 삭제 (예: 스킬 삭제 시 정리)
     */
    async deleteAgentSkillsBySkill(params: { skillName: string; tenantId?: string }): Promise<void> {
        try {
            const tenantId = params.tenantId || window.$tenantName;
            await storage.delete('agent_skills', {
                match: {
                    tenant_id: tenantId,
                    skill_name: params.skillName
                }
            });
        } catch (error) {
            console.error('[ProcessGPTBackend] deleteAgentSkillsBySkill error:', error);
            throw error;
        }
    }

    async checkAgentAlias(alias: string, id: string) {
        try {
            const options = {
                match: {
                    alias: alias,
                    tenant_id: window.$tenantName
                }
            };
            const existingAgent = await storage.getObject('users', options);
            if (existingAgent && existingAgent.id !== id) {
                return { error: true, message: 'Alias already exists' };
            }
            return { error: false, message: 'Alias is available' };
        } catch (error) {
            //@ts-ignore
            return { error: true, message: error.message };
        }
    }

    async fetchAgentData(endpoint: string) {
        try {
            const response = await axios.get(`/completion/multi-agent/fetch-data?agent_url=${encodeURIComponent(endpoint)}`);
            return response.data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async setupAgentKnowledge(params: { agent_id: string; goal?: string | null; persona?: string | null }): Promise<any> {
        try {
            const response = await axios.post('/agent-feedback/setup-agent-knowledge', params);
            return response.data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getUserInfo() {
        try {
            const user = await storage.getUserInfo();
            return user;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async updateUserInfo(value: any) {
        try {
            if (value.type === 'update') {
                value.user.tenant_id = window.$tenantName;
                await storage.putObject('users', value.user);
                const user: any = await this.getUserInfo();
                if (user && value.user.id === user.uid) {
                    const userInfo = {
                        email: value.user.email,
                        user_metadata: {
                            name: value.user.username
                        }
                    };
                    await this.updateUser(userInfo);
                    await storage.writeUserData(value);
                }
            } else if (value.type === 'delete') {
                await storage.delete('users', { match: { id: value.user.id } });
            }
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async delegateSuperAdmin(targetUserId: string) {
        try {
            if (!targetUserId) {
                throw new Error('Target user is required');
            }

            const result: any = await storage.callProcedure('delegate_super_admin', {
                p_new_super_admin_id: targetUserId,
                p_tenant_id: window.$tenantName
            });

            const payload = Array.isArray(result) ? result[0] : result;
            if (!payload || payload.success === false) {
                throw new Error(payload?.error || 'Failed to delegate super admin');
            }

            // 위임 직후 현재 사용자는 admin으로 강등되므로 로컬 상태를 즉시 동기화
            localStorage.setItem('role', 'admin');
            localStorage.setItem('isAdmin', 'true');
            window.dispatchEvent(new CustomEvent('localStorageChange', { detail: { key: 'role', value: 'admin' } }));
            window.dispatchEvent(new CustomEvent('localStorageChange', { detail: { key: 'isAdmin', value: true } }));

            return payload;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async uploadDefinition(file: File, path: string) { }

    async getLock(id: string) {
        try {
            const options = {
                match: {
                    id: id,
                    tenant_id: window.$tenantName
                }
            };
            const lock = await storage.getObject('lock', options);
            return lock;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async setLock(lockObj: any) {
        try {
            const putObj: any = {
                id: lockObj.id,
                user_id: lockObj.user_id,
                tenant_id: window.$tenantName
            };
            const lock = await this.getLock(lockObj.id);
            if (lock && lock.tenant_id === window.$tenantName) {
                putObj.uuid = lock.uuid;
                await storage.putObject('lock', putObj);
            } else {
                await storage.putObject('lock', putObj);
            }
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async deleteLock(id: string) {
        try {
            const options = {
                match: {
                    id: id,
                    tenant_id: window.$tenantName
                }
            };
            await storage.delete('lock', options);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    // Force checkout: notify the current editor that someone else is taking over
    async forceCheckout(id: string, newUserId: string) {
        try {
            const lock = await this.getLock(id);
            if (lock && lock.user_id && lock.user_id !== newUserId) {
                // Update lock with force_checkout info
                const putObj: any = {
                    id: id,
                    user_id: lock.user_id,
                    tenant_id: window.$tenantName,
                    uuid: lock.uuid,
                    force_checkout_by: newUserId,
                    force_checkout_at: new Date().toISOString()
                };
                await storage.putObject('lock', putObj);
                return { success: true, previousUser: lock.user_id };
            }
            return { success: false, previousUser: null };
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    // Clear force checkout flags after handover is complete
    async clearForceCheckout(id: string) {
        try {
            const lock = await this.getLock(id);
            if (lock) {
                const putObj: any = {
                    id: id,
                    user_id: lock.user_id,
                    tenant_id: window.$tenantName,
                    uuid: lock.uuid,
                    force_checkout_by: null,
                    force_checkout_at: null
                };
                await storage.putObject('lock', putObj);
            }
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getTenants() {
        try {
            const uid: string = localStorage.getItem('uid') || '';
            const tenants = await storage.list('tenants', {
                match: {
                    owner: uid
                }
            });
            return tenants;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getTenant(tenantId: string) {
        try {
            const tenant = await storage.getString('tenants', {
                match: {
                    id: tenantId
                },
                column: 'id'
            });
            return tenant;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async setTenant(tenantId: string) {
        try {
            if (!tenantId) {
                return;
            }
            const user: any = await this.getUserInfo();
            if (!user || !user.uid) {
                return false;
            }
            const user_id = user.uid;
            const request = {
                input: {
                    user_id: user_id,
                    user_info: {
                        app_metadata: {
                            tenant_id: tenantId
                        }
                    }
                }
            };
            const response = await axios.post('/completion/set-tenant', request);
            if (response.status === 200) {
                // auth.users 메타데이터 갱신 후에도 클라이언트 JWT는 그대로이므로 RLS(tenant_id())가 옛 tenant_id 를 씀.
                // refresh 로 새 access token 을 받아 app_metadata.tenant_id 와 DB 를 맞춘다.
                await storage.refreshSession({ clearOnError: false });

                const isOwner = await storage.checkTenantOwner(tenantId);
                // email/username을 넣지 않으면 upsert 시 새 행은 null로 들어가 유령 레코드가 됨 (setTenant가 원인)
                const putObj: any = {
                    id: user_id,
                    tenant_id: tenantId,
                    email: user.email ?? (typeof localStorage !== 'undefined' ? localStorage.getItem('email') : null) ?? undefined,
                    username: user.name ?? (typeof localStorage !== 'undefined' ? localStorage.getItem('userName') : null) ?? undefined
                };
                if (isOwner) {
                    putObj.role = 'superAdmin';
                    putObj.is_admin = true;
                }
                // 일반 구성원의 role/is_admin은 가입 trigger가 사전등록 정보를 기준으로
                // 이미 설정한다. 여기서 'user'로 upsert하면 admin/reviewer 등의 예약 권한을
                // 로그인 직후 덮어쓰므로, tenant 소유자가 아닌 경우 권한 컬럼을 보내지 않는다.
                //
                // users 의 INSERT RLS 는 admin 이상만 허용한다(users_insert_admin). upsert 는 행이
                // 이미 있어도 INSERT 정책을 먼저 검사하므로, 일반 구성원은 여기서 403 이 나고
                // setTenant 가 false 를 돌려 /tenant/manage?clear=true ↔ / 무한 리다이렉트에 빠진다.
                // 가입 trigger 가 이미 행을 만들어 둔 경우엔 본인 UPDATE(users_update_self_or_admin)로
                // 비어 있는 email/username 만 채운다.
                const existing: any = isOwner
                    ? null
                    : await storage.getObject('users', { match: { id: user_id, tenant_id: tenantId } }).catch(() => null);
                if (existing?.id) {
                    const patch: any = {};
                    if (!existing.email && putObj.email) patch.email = putObj.email;
                    if (!existing.username && putObj.username) patch.username = putObj.username;
                    if (Object.keys(patch).length > 0) {
                        await window.$supabase.from('users').update(patch).eq('id', user_id).eq('tenant_id', tenantId);
                    }
                } else {
                    await storage.putObject('users', putObj);
                }
                return await storage.isConnection();
            } else {
                return false;
            }
        } catch (error) {
            //@ts-ignore
            // console.log(error);
            return false;
            // throw new Error(error.message);
        }
    }

    async putTenant(tenantId: string) {
        try {
            if (!tenantId) {
                throw new Error('Tenant ID cannot be null or empty');
            }
            await storage.putObject('tenants', { id: tenantId });
            const user: any = await this.getUserInfo();
            await storage.putObject('users', {
                id: user.uid,
                email: user.email,
                username: user.name,
                role: 'superAdmin',
                is_admin: true,
                tenant_id: tenantId
            });

            // 새 테넌트를 만든 직후에는 JWT 의 app_metadata.tenant_id 가 아직 '직전 테넌트' 를 가리킨다.
            // 그 상태로 두면 RLS 의 public.tenant_id() 가 옛 테넌트를 반환해
            // (1) 신규 테넌트 화면에 이전 테넌트의 채팅/인스턴스/프로세스가 보이고
            // (2) 아래 기본 프로세스 복제본이 이전 테넌트에 저장된다.
            // → 시드 데이터를 넣기 전에 반드시 클레임을 새 테넌트로 갱신한다.
            await this.setTenant(tenantId);
            setCachedJwtTenantId(tenantId);
            try {
                localStorage.setItem('tenantId', tenantId);
            } catch (e) { }

            if (window.$tenantName !== 'localhost') {
                for (const process of defaultProcessesData.defaultProcesses) {
                    try {
                        await this.duplicateDefinition(
                            {
                                id: process.id,
                                name: process.name,
                                author_uid: process.author_uid
                            },
                            tenantId
                        );
                    } catch (error) {
                        console.warn(`Failed to duplicate process ${process.id}:`, error);
                    }
                }
            }
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async deleteTenant(tenantId: string) {
        try {
            await storage.delete('tenants', { match: { id: tenantId } });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async restoreTenant(tenantId: string) {
        try {
            await storage.putObject('tenants', { id: tenantId, is_deleted: false, deleted_at: null });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async inviteUser(userInfo: any) {
        try {
            const request = {
                input: userInfo
            };
            const response = await axios.post('/completion/invite-user', request);
            if (response.status === 200) {
                if (response.data) {
                    return response.data;
                } else {
                    const newUser = await storage.getObject('users', {
                        match: {
                            email: userInfo.email,
                            tenant_id: userInfo.tenant_id
                        }
                    });
                    return { user: newUser };
                }
            } else {
                return { error: true, message: response.data.message };
            }
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async createUser(userInfo: any) {
        try {
            const request = {
                input: userInfo
            };
            const response = await axios.post('/completion/create-user', request);
            if (response.status === 200) {
                if (response.data) {
                    return response.data;
                } else {
                    const newUser = await storage.getObject('users', {
                        match: {
                            email: userInfo.email,
                            tenant_id: window.$tenantName
                        }
                    });
                    return { user: newUser };
                }
            } else {
                return { error: true, message: response.data.message };
            }
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async updateUser(userInfo: any) {
        try {
            const user: any = await this.getUserInfo();
            if (user && user.uid) {
                const user_id = user.uid;
                const request = {
                    input: {
                        user_id: user_id,
                        user_info: userInfo
                    }
                };
                const response = await axios.post('/completion/update-user', request);
                return response.data;
            }
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getWorkListAll() {
        try {
            const list = await this.getWorkList();
            return list;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async uploadImage(fileName: string, image: File) {
        try {
            return await storage.uploadImage(fileName, image);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getImageUrl(fileName: string) {
        try {
            return await storage.getImageUrl(fileName);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async uploadFile(fileName: string, file: File, options?: any, onProgress?: (progress: number) => void) {
        try {
            let result: any = null;
            if (!options) {
                return await storage.uploadFile(fileName, file);
            }
            await this.uploadFileToStorage(file, options, onProgress)
                .then(async (response) => {
                    if (response) {
                        await this.putInstanceSource({
                            id: options.file_id,
                            proc_inst_id: options.proc_inst_id,
                            file_name: fileName,
                            file_path: response.public_url,
                            is_process: true,
                            file_id: response.file_path
                        });
                        result = { success: true, message: 'File uploaded successfully' };
                    } else {
                        result = { error: true, message: response.message };
                    }
                })
                .catch((error) => {
                    result = { error: true, message: error.message };
                });

            // 드라이브 업로드는 비동기로 백그라운드에서 처리
            this.getDriveInfo()
                .then((checkDrive) => {
                    if (checkDrive) {
                        this.uploadFileToDrive(fileName, file, options).catch((error) => {
                            // 백그라운드 에러는 콘솔에만 출력 (무시)
                            console.error('드라이브 업로드 실패:', error);
                        });
                    }
                })
                .catch((error) => {
                    // 드라이브 정보 확인 실패도 무시
                    console.error('드라이브 정보 확인 실패:', error);
                });

            return result;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async uploadFileToStorage(file: File, options?: any, onProgress?: (progress: number) => void) {
        try {
            const formData = new FormData();
            formData.append('file', file);
            formData.append('tenant_id', window.$tenantName);
            formData.append('options', JSON.stringify(options));

            const response = await axios.post('/memento/save-to-storage', formData, {
                headers: {
                    'Content-Type': 'multipart/form-data'
                },
                onUploadProgress: (progressEvent) => {
                    if (onProgress && progressEvent.total) {
                        const percent = Math.round((progressEvent.loaded * 100) / progressEvent.total);
                        onProgress(percent);
                    }
                }
            });

            return response.data;
        } catch (error) {
            const err: any = error;
            const status = err?.response?.status;
            const detail = err?.response?.data?.detail || err?.response?.data?.message || err?.message || '알 수 없는 오류';

            if (status === 504 || status === 408) {
                throw new Error('파일 처리 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.');
            }
            if (typeof detail === 'string' && detail.toLowerCase().includes('timeout')) {
                throw new Error('파일 처리 중 타임아웃이 발생했습니다. 파일 크기를 줄이거나 잠시 후 다시 시도해 주세요.');
            }
            throw new Error(`파일 업로드 실패: ${detail}`);
        }
    }

    async uploadFileToDrive(fileName: string, file: File, options?: any) {
        try {
            const formData = new FormData();
            formData.append('file', file);
            formData.append('file_name', fileName);
            formData.append('tenant_id', window.$tenantName);
            if (options && options.folder_path) {
                formData.append('folder_path', options.folder_path);
            }

            const response = await axios.post('/memento/save-to-drive', formData, {
                headers: {
                    'Content-Type': 'multipart/form-data'
                }
            });

            if (response.status === 200) {
                if (options && options.chat_room_id) {
                    const putObj = {
                        id: response.data.file_id,
                        file_name: response.data.file_name,
                        file_path: response.data.download_link,
                        chat_room_id: options.chat_room_id,
                        user_name: options.user_name,
                        tenant_id: window.$tenantName
                    };
                    await storage.putObject('chat_attachments', putObj);
                }
                return response.data;
            } else {
                throw new Error(response.data.message);
            }
        } catch (error) {
            const checkDrive = await this.getDriveInfo();
            if (!checkDrive) {
                throw new Error('구글 드라이브 연동이 필요합니다. 관리자에게 문의하세요.');
            } else {
                throw new Error('파일 업로드 실패: ' + (error.message ? error.message : '재로그인 후 다시 시도하세요.'));
            }
        }
    }

    async getDriveInfo() {
        try {
            const response = await storage.getObject('tenant_oauth', {
                match: {
                    tenant_id: window.$tenantName
                }
            });
            return response;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async saveDriveInfo(driveInfo: any) {
        try {
            await storage.putObject('tenant_oauth', driveInfo);
            const drive = await storage.getObject('tenant_oauth', {
                match: {
                    tenant_id: window.$tenantName
                }
            });

            if (!drive.google_credentials || !drive.google_credentials_updated_at) {
                const response = await axios.get('/memento/auth/google/url?tenant_id=' + window.$tenantName);
                if (response.data && response.data.auth_url) {
                    location.href = response.data.auth_url;
                } else {
                    throw new Error(response.data.message);
                }
            }
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async getGitConfigs() {
        try {
            return (
                (await storage.list('tenant_git_config', {
                    match: { tenant_id: window.$tenantName }
                })) || []
            );
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async saveGitConfig(config: {
        id?: string;
        provider: string;
        base_url?: string;
        username: string;
        token: string;
        is_default: boolean;
    }) {
        try {
            if (config.is_default) {
                const existing = await storage.list('tenant_git_config', {
                    match: { tenant_id: window.$tenantName }
                });
                for (const item of existing || []) {
                    if (item.id !== config.id && item.is_default) {
                        await storage.putObject('tenant_git_config', { ...item, is_default: false }, { onConflict: 'id' });
                    }
                }
            }
            const payload: any = {
                tenant_id: window.$tenantName,
                provider: config.provider,
                base_url: config.base_url || null,
                username: config.username,
                token: config.token,
                is_default: config.is_default,
                updated_at: new Date().toISOString()
            };
            if (config.id) {
                payload.id = config.id;
                await storage.putObject('tenant_git_config', payload, { onConflict: 'id' });
            } else {
                await storage.putObject('tenant_git_config', payload, { onConflict: 'tenant_id,provider' });
            }
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async deleteGitConfig(id: string) {
        try {
            await storage.delete(`tenant_git_config/${id}`, { key: 'id' });
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async callbackOAuth() {
        try {
            const urlParams = new URLSearchParams(window.location.search);
            const code = urlParams.get('code');
            const state = urlParams.get('state');
            const scope = urlParams.get('scope');
            const email = localStorage.getItem('email');

            const response = await fetch('/memento/auth/google/callback', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code, state, scope, user_email: email })
            });
            const result = await response.json();
            if (result.success) {
                console.log('OAuth 성공');
            }
        } catch (error) {
            console.error('OAuth 실패:', error);
        }
    }

    async getFileUrl(path: string, options?: any) {
        try {
            if (options && options.storageType == 'drive') {
                const filePath = await storage.getString('chat_attachments', {
                    column: 'file_path',
                    match: {
                        id: path,
                        tenant_id: window.$tenantName
                    }
                });
                if (filePath) {
                    return filePath;
                } else {
                    return null;
                }
            } else {
                return await storage.getFileUrl(path);
            }
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async downloadFile(path: string) {
        try {
            return await storage.downloadFile(path);
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async processFile(file: any, options?: any) {
        try {
            let file_path = '';
            let original_filename = '';
            if (options.storageType == 'drive') {
                if (options && options.folder_path) {
                    file_path = file.file_id;
                } else {
                    file_path = file.file_name;
                }
                original_filename = file.file_name;
            } else {
                file_path = file.fullPath.replace('files/', '');
                original_filename = file.original_filename;
            }

            const response = await axios.post(
                '/memento/process',
                {
                    file_path: file_path,
                    original_filename: original_filename,
                    storage_type: options.storageType,
                    tenant_id: window.$tenantName,
                    options: options
                },
                {
                    headers: {
                        'Content-Type': 'application/json'
                    }
                }
            );
            return response.data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * Google Drive 폴더(tenant 설정에 저장된 folder_id)의 파일들을 문서 처리(인덱싱)합니다.
     * - 기존 `processFile()`과 분리된 신규 호출로, 기존 로직에 영향이 없습니다.
     * - 백엔드가 폴더 전체 처리를 지원하는 경우(file_path 없이 storage_type="drive") 이를 사용합니다.
     */
    async processDriveFolder(options?: { drive_folder_id?: string;[key: string]: any }) {
        try {
            const response = await axios.post(
                '/memento/process',
                {
                    storage_type: 'drive',
                    tenant_id: window.$tenantName,
                    options: options || {}
                },
                {
                    headers: {
                        'Content-Type': 'application/json'
                    }
                }
            );
            return response.data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * Google Drive 폴더 문서 처리(인덱싱) 작업 상태 조회.
     * 백엔드 구현/배포 환경에 따라 경로가 다를 수 있어, 우선순위대로 시도합니다.
     */
    async getDriveFolderProcessStatus(params?: { tenant_id?: string; job_id?: string }) {
        const tenantId = params?.tenant_id || window.$tenantName;
        const jobId = params?.job_id;

        const tryGet = async (url: string) => {
            return await axios.get(url, {
                params: {
                    tenant_id: tenantId,
                    ...(jobId ? { job_id: jobId } : {})
                },
                headers: {
                    'Content-Type': 'application/json'
                }
            });
        };

        try {
            // 1) 문서/계획에서 기대하는 형태(기본 prefix 포함)
            const res = await tryGet('/memento/process/drive/status');
            return res.data;
        } catch (e1) {
            try {
                // 2) prefix 없는 형태
                const res = await tryGet('/process/drive/status');
                return res.data;
            } catch (e2) {
                // 3) 일부 구현에서 사용할 수 있는 경로
                const res = await tryGet('/memento/process/status');
                return res.data;
            }
        }
    }

    async getAttachments(chatRoomId: string, callback: (attachment: any) => void) {
        const channelName = `chat_attachments_${chatRoomId}_${Date.now()}`;
        const subscription = await storage.watch(
            'chat_attachments',
            channelName,
            (payload) => {
                if ((payload && payload.new && payload.eventType === 'INSERT') || payload.eventType === 'UPDATE') {
                    const attachment = payload.new;
                    if (callback) {
                        callback(attachment);
                    }
                }
            },
            {
                filter: `chat_room_id=eq.${chatRoomId}`
            }
        );

        if (callback) {
            const attachments = await storage.list('chat_attachments', {
                match: {
                    chat_room_id: chatRoomId
                }
            });
            if (attachments && attachments.length > 0) {
                for (const attachment of attachments) {
                    callback(attachment);
                }
            }
        }

        return subscription;
    }

    async getEmbedding(text) {
        const response = await axios.post(
            '/completion/langchain-chat/embeddings',
            JSON.stringify({
                text: text,
                model: 'text-embedding-3-small',
                vendor: 'openai'
            }),
            {
                headers: {
                    'Content-Type': 'application/json'
                }
            }
        );
        const data = response.data;
        return data.embedding;
    }

    async updateVectorStore(content: string, type: string) {
        try {
            const embedding = await this.getEmbedding(content);
            await storage.putObject('documents', {
                id: this.uuid(),
                content: content,
                metadata: {
                    tenant_id: window.$tenantName,
                    type: type
                },
                embedding: embedding
            });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async putUserPermission(permission: any) {
        try {
            // ID 생성: target_type에 따라 다른 조합 사용
            let idSuffix = '';
            if (permission.target_type === 'user') {
                idSuffix = permission.user_id;
            } else if (permission.target_type === 'organization') {
                idSuffix = permission.organization_id;
            } else if (permission.target_type === 'org_group') {
                idSuffix = permission.org_group_id;
            }

            const permissionData = {
                ...permission,
                id: `${permission.proc_def_id}_${idSuffix}`,
                tenant_id: window.$tenantName
            };

            await storage.putObject('user_permissions', permissionData);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async deleteUserPermission(options: any) {
        try {
            await storage.delete('user_permissions', options);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * 사용자별 프로세스 권한 체크
     * @param options
     *  proc_def_id: 프로세스 정의 ID
     *  user_id: 사용자 ID
     *  user_organizations: 사용자 소속 조직 ID 배열 (선택)
     * @returns
     */
    async getUserPermissions(options: any) {
        try {
            let filter: any = {};
            if (options.proc_def_id && options.user_id) {
                filter = {
                    p_user_id: options.user_id,
                    p_proc_def_id: options.proc_def_id
                };
                // 조직 정보가 있으면 추가
                if (options.user_organizations) {
                    filter.p_user_organizations = options.user_organizations;
                }
            } else if (options.proc_def_id && !options.user_id) {
                filter = {
                    p_proc_def_id: options.proc_def_id
                };
            }

            // v2 함수 우선 시도, 없으면 기존 함수 사용
            try {
                const result = await storage.callProcedure('check_process_permission_v2', filter);
                if (result && result.length > 0) {
                    return result;
                }
            } catch (e) {
                // v2 함수가 없으면 기존 함수 사용
                const result = await storage.callProcedure('check_process_permission', filter);
                if (result && result.length > 0) {
                    return result;
                }
            }
            return null;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * 조직 그룹 목록 조회
     * @returns org_chart_groups 목록
     */
    async getOrgChartGroupList() {
        try {
            const filter = {
                match: { tenant_id: window.$tenantName },
                orderBy: 'name',
                sort: 'asc'
            };
            const result = await storage.list('org_chart_groups', filter);
            return result || [];
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * 프로세스에 대한 병합된 권한 조회 (사용자의 모든 권한 OR 병합)
     * @param options proc_def_id, user_id, user_organizations
     * @returns { has_readable, has_executable, has_writable }
     */
    async getMergedPermission(options: any) {
        try {
            const filter = {
                p_proc_def_id: options.proc_def_id,
                p_user_id: options.user_id,
                p_user_organizations: options.user_organizations || []
            };
            const result = await storage.callProcedure('get_merged_permission', filter);
            if (result && result.length > 0) {
                return result[0];
            }
            return { has_readable: false, has_executable: false, has_writable: false };
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * 현재 사용자의 특정 프로세스에 대한 권한 체크
     * 직접 쿼리로 사용자, 조직, 조직그룹 권한을 모두 확인하여 병합
     * @param procDefId 프로세스 정의 ID
     * @returns { readable, executable, writable, isPublic }
     */
    async checkProcessPermission(
        procDefId: string
    ): Promise<{ readable: boolean; executable: boolean; writable: boolean; isPublic: boolean }> {
        try {
            const uid = localStorage.getItem('uid');
            const role = localStorage.getItem('role');
            const isAdmin = localStorage.getItem('isAdmin') === 'true';

            // superAdmin 또는 admin은 모든 권한 있음
            if (role === 'superAdmin' || isAdmin) {
                return { readable: true, executable: true, writable: true, isPublic: false };
            }

            if (!uid) {
                return { readable: false, executable: false, writable: false, isPublic: false };
            }

            // 해당 프로세스에 정의된 모든 권한 조회
            const allPermissions = await storage.list('user_permissions', {
                match: { proc_def_id: procDefId, tenant_id: window.$tenantName }
            });

            // 권한이 정의되지 않은 프로세스는 공개 (모든 권한 있음)
            if (!allPermissions || allPermissions.length === 0) {
                return { readable: true, executable: true, writable: true, isPublic: true };
            }

            // 사용자의 조직 목록 가져오기
            const { getCurrentUserOrganizations } = await import('@/utils/organizationUtils');
            const userOrganizations = await getCurrentUserOrganizations();

            // 사용자가 속한 조직 그룹 가져오기
            const userOrgGroupIds: string[] = [];
            if (userOrganizations.length > 0) {
                try {
                    const orgGroups = await this.getOrgChartGroupList();
                    for (const group of orgGroups) {
                        const groupTeams = await storage.list('org_chart_group_teams', { match: { group_id: group.id } });
                        const groupTeamIds = groupTeams.map((t: any) => t.team_id);
                        const hasUserOrg = userOrganizations.some((orgId) => groupTeamIds.includes(orgId));
                        if (hasUserOrg) {
                            userOrgGroupIds.push(group.id);
                        }
                    }
                } catch (e) {
                    console.warn('[checkProcessPermission] 조직 그룹 조회 실패:', e);
                }
            }

            // 사용자에게 적용되는 권한 필터링
            const applicablePermissions = allPermissions.filter((p: any) => {
                // 직접 사용자 권한
                if (p.target_type === 'user' && p.user_id === uid) {
                    return true;
                }
                // legacy 권한 (target_type 없이 user_id만 있는 경우)
                if (!p.target_type && p.user_id === uid) {
                    return true;
                }
                // 조직 권한
                if (p.target_type === 'organization' && userOrganizations.includes(p.organization_id)) {
                    return true;
                }
                // 조직 그룹 권한
                if (p.target_type === 'org_group' && userOrgGroupIds.includes(p.org_group_id)) {
                    return true;
                }
                return false;
            });

            // 적용 가능한 권한 병합 (OR 연산)
            let readable = false;
            let executable = false;
            let writable = false;

            for (const perm of applicablePermissions) {
                if (perm.readable) readable = true;
                if (perm.executable) executable = true;
                if (perm.writable) writable = true;
            }

            return { readable, executable, writable, isPublic: false };
        } catch (error) {
            console.error('[checkProcessPermission] 권한 체크 실패:', error);
            return { readable: false, executable: false, writable: false, isPublic: false };
        }
    }

    /**
     * 프로세스별 권한 목록 조회 (설정된 모든 권한)
     * @param procDefId 프로세스 정의 ID
     * @returns 권한 목록
     */
    async getPermissionsByProcDef(procDefId: string) {
        try {
            const filter = {
                match: {
                    proc_def_id: procDefId,
                    tenant_id: window.$tenantName
                }
            };
            const result = await storage.list('user_permissions', filter);
            return result || [];
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async checkUsePermissions() {
        try {
            const permissionCount = await storage.getCount('user_permissions');
            if (permissionCount > 0) {
                return true;
            } else {
                return false;
            }
        } catch (error) {
            console.log(error);
        }
    }

    /**
     * 현재 사용자가 접근 가능한 모든 proc_def_id 목록 조회
     * 사용자, 조직, 조직그룹 기반 권한 모두 체크
     * @param permissionType - 'readable' | 'executable' | 'writable'
     * @returns proc_def_id 배열
     */
    async getAccessibleProcDefIds(permissionType: 'readable' | 'executable' | 'writable' = 'readable'): Promise<string[]> {
        const uid = localStorage.getItem('uid');
        if (!uid) {
            return [];
        }

        try {
            // 1. 사용자의 조직 목록 가져오기
            const { getCurrentUserOrganizations } = await import('@/utils/organizationUtils');
            const userOrganizations = await getCurrentUserOrganizations();

            // 2. 사용자가 속한 조직 그룹 가져오기
            const userOrgGroupIds: string[] = [];
            if (userOrganizations.length > 0) {
                try {
                    const orgGroups = await this.getOrgChartGroupList();
                    for (const group of orgGroups) {
                        const groupTeams = await storage.list('org_chart_group_teams', { match: { group_id: group.id } });
                        const groupTeamIds = groupTeams.map((t: any) => t.team_id);
                        const hasUserOrg = userOrganizations.some((orgId) => groupTeamIds.includes(orgId));
                        if (hasUserOrg) {
                            userOrgGroupIds.push(group.id);
                        }
                    }
                } catch (e) {
                    console.warn('[getAccessibleProcDefIds] 조직 그룹 조회 실패:', e);
                }
            }

            // 3. 모든 유형의 권한 조회
            const allPermissions: any[] = [];

            // 사용자 직접 권한
            const userPermissions = await storage.list('user_permissions', {
                match: { user_id: uid, tenant_id: window.$tenantName }
            });
            if (userPermissions && userPermissions.length > 0) {
                const filteredUserPerms = userPermissions.filter((p: any) => !p.target_type || p.target_type === 'user');
                allPermissions.push(...filteredUserPerms);
            }

            // 조직 권한
            for (const orgId of userOrganizations) {
                const orgPermissions = await storage.list('user_permissions', {
                    match: { organization_id: orgId, target_type: 'organization', tenant_id: window.$tenantName }
                });
                if (orgPermissions && orgPermissions.length > 0) {
                    allPermissions.push(...orgPermissions);
                }
            }

            // 조직 그룹 권한
            for (const groupId of userOrgGroupIds) {
                const groupPermissions = await storage.list('user_permissions', {
                    match: { org_group_id: groupId, target_type: 'org_group', tenant_id: window.$tenantName }
                });
                if (groupPermissions && groupPermissions.length > 0) {
                    allPermissions.push(...groupPermissions);
                }
            }

            // 4. 지정된 권한 타입이 있는 것만 필터링
            const filteredPermissions = allPermissions.filter((p) => p[permissionType] === true);

            // 5. proc_def_id 추출
            const accessibleIds = new Set<string>();
            for (const permission of filteredPermissions) {
                if (permission.proc_def_id) {
                    accessibleIds.add(permission.proc_def_id);
                }
                if (permission.proc_def_ids) {
                    this.extractProcDefIds(permission.proc_def_ids, accessibleIds);
                }
            }

            return Array.from(accessibleIds);
        } catch (error) {
            console.error('[getAccessibleProcDefIds] 오류:', error);
            return [];
        }
    }

    async addSampleProcess() {
        try {
            const response = await axios.post('/completion/insert-sample');
            // console.log(response.data);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async createThreadId() {
        try {
            const serverUrl = 'http://127.0.0.1:2024';
            const threadRes = await axios.post(`${serverUrl}/threads`, JSON.stringify({}), {
                headers: { 'Content-Type': 'application/json' }
            });
            const threadData = threadRes.data;
            const currentThreadId = threadData.thread_id;
            return currentThreadId;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async sendMessageWithThreadId(threadId: string, message: string, chatRoomId: string) {
        try {
            const serverUrl = 'http://127.0.0.1:2024';
            const assistantId = 'agent';

            const runRes = await axios.post(
                `${serverUrl}/threads/${threadId}/runs`,
                JSON.stringify({
                    assistant_id: assistantId,
                    input: {
                        messages: [{ role: 'user', content: message }]
                    }
                }),
                {
                    headers: { 'Content-Type': 'application/json' }
                }
            );
            const runData = runRes.data;
            const runId = runData.run_id;

            let messages = [];
            const streamRes = await axios.get(`${serverUrl}/threads/${threadId}/runs/${runId}/stream`, {
                headers: { 'Content-Type': 'application/json' }
            });
            if (streamRes.status === 200) {
                const result = streamRes.data;
                const data = result.split('data: ').pop();
                if (data) {
                    const json = JSON.parse(data);
                    if (json && json.messages) {
                        messages = json.messages;
                    }
                }
            }

            const aiMessage = messages.filter((message: any) => message.type === 'ai').pop();
            const newMessage = {
                name: 'system',
                role: 'system',
                email: 'system@uengine.org',
                image: '',
                content: aiMessage.content,
                timeStamp: new Date().toISOString()
            };
            await this.updateInstanceChat(chatRoomId, newMessage, threadId);

            return newMessage;
        } catch (error) {
            console.error('Error:', error);
        }
    }

    async listMarketplaceDefinition(tagOrKeyword?: string, isSearch = false, limit?: number, offset = 0) {
        try {
            // 컴포넌트 id 별 최신 버전만 노출하는 뷰에서 조회(버전/패키지 인지형).
            const sourceTable = 'proc_def_marketplace_latest';
            const selectColumns =
                'uuid, id, name, description, image, tags, author_name, author_uid, import_count, category, version, package_path';

            // 검색 기능이 활성화된 경우 - DB 레벨에서 검색
            if (isSearch && tagOrKeyword && tagOrKeyword.trim() !== '') {
                const keyword = tagOrKeyword.trim();
                const searchPattern = `%${keyword}%`;

                // Supabase를 직접 사용하여 DB 레벨에서 검색
                let query = window.$supabase
                    .from(sourceTable)
                    .select(selectColumns)
                    .or(`name.ilike.${searchPattern},author_name.ilike.${searchPattern},tags.ilike.${searchPattern}`)
                    .order('import_count', { ascending: false });

                if (limit !== undefined) {
                    query = query.range(offset, offset + limit - 1);
                }

                const { data, error } = await query;

                if (error) {
                    console.error('검색 중 오류:', error);
                    return [];
                }

                return data || [];
            }
            // 태그 필터링 - DB 레벨에서 필터링
            else if (tagOrKeyword && tagOrKeyword !== 'all') {
                const searchPattern = `%${tagOrKeyword}%`;

                let query = window.$supabase
                    .from(sourceTable)
                    .select(selectColumns)
                    .ilike('tags', searchPattern)
                    .order('import_count', { ascending: false });

                if (limit !== undefined) {
                    query = query.range(offset, offset + limit - 1);
                }

                const { data, error } = await query;

                if (error) {
                    console.error('태그 필터링 중 오류:', error);
                    return [];
                }

                return data || [];
            }
            // 전체 목록 조회
            else {
                const options: any = {
                    key: selectColumns,
                    orderBy: 'import_count',
                    sort: 'desc'
                };

                if (limit !== undefined) {
                    options.range = {
                        from: offset,
                        to: offset + limit - 1
                    };
                }

                const list = await storage.list(sourceTable, options);

                if (!Array.isArray(list)) {
                    console.error('storage.list가 배열을 반환하지 않았습니다:', list);
                    return [];
                }

                return list;
            }
        } catch (error) {
            console.error('❌ [백엔드] listMarketplaceDefinition 오류:', error);
            return [];
        }
    }

    /** 특정 컴포넌트 id 의 모든 등록 버전 목록(최신순). */
    async listMarketplaceVersions(componentId: string) {
        try {
            const { data, error } = await window.$supabase
                .from('proc_def_marketplace')
                .select('uuid, id, name, version, package_path, source_arcv_id, created_at, import_count, category')
                .eq('id', componentId)
                .order('created_at', { ascending: false });
            if (error) {
                console.error('[백엔드] listMarketplaceVersions 오류:', error);
                return [];
            }
            return data || [];
        } catch (error) {
            console.error('[백엔드] listMarketplaceVersions 오류:', error);
            return [];
        }
    }

    async getAllMarketplaceTags() {
        try {
            // Supabase를 직접 사용하여 tags 컬럼만 조회(최신 버전 뷰)
            const { data, error } = await window.$supabase.from('proc_def_marketplace_latest').select('tags');

            if (error) {
                console.error('태그 목록 조회 중 오류:', error);
                return [];
            }

            if (!Array.isArray(data)) {
                console.error('태그 목록이 배열이 아닙니다:', data);
                return [];
            }

            // 모든 태그를 수집하고 중복 제거
            const tagsSet = new Set();
            data.forEach((item) => {
                if (item.tags) {
                    // 쉼표로 구분된 태그를 분리하고 중복 제거
                    item.tags.split(',').forEach((tag) => {
                        const trimmedTag = tag ? tag.trim() : '';
                        if (trimmedTag) {
                            tagsSet.add(trimmedTag);
                        }
                    });
                }
            });

            return Array.from(tagsSet);
        } catch (error) {
            console.error('[백엔드] getAllMarketplaceTags 오류:', error);
            return [];
        }
    }

    async deleteMarketplaceDefinition(definitionId: string) {
        try {
            const { error } = await window.$supabase.from('proc_def_marketplace').delete().eq('id', definitionId);

            if (error) {
                throw new Error(error.message);
            }

            return true;
        } catch (error) {
            console.error('[백엔드] deleteMarketplaceDefinition 오류:', error);
            throw error;
        }
    }

    async getMarketplaceDefinitionBpmn(uuid: string) {
        try {
            const response = await storage.getObject('proc_def_marketplace', {
                match: {
                    uuid: uuid
                }
            });

            if (!response || !response.bpmn) {
                throw new Error('BPMN 데이터를 찾을 수 없습니다.');
            }

            return response.bpmn;
        } catch (error) {
            console.error('[백엔드] getMarketplaceDefinitionBpmn 오류:', error);
            throw error;
        }
    }

    /**
     * @deprecated 레거시 마켓플레이스 복사 API. 이제 표준 패키지 설치 경로(installProcessComponent)로 위임한다.
     * 최소 정보({id, name, author_uid})만 넘어와도 마켓플레이스 최신 행을 조회해 설치한다.
     */
    async duplicateDefinition(definition: any, tenantId?: string) {
        try {
            // package_path/definition 이 이미 실려 있으면 그대로, 아니면 최신 행 조회.
            let entry = definition;
            if (!definition.package_path && !definition.definition) {
                const { data } = await window.$supabase.from('proc_def_marketplace_latest').select('*').eq('id', definition.id).limit(1);
                if (Array.isArray(data) && data.length > 0) {
                    entry = { ...data[0], ...definition };
                }
            }
            return await this.installProcessComponent(entry, tenantId);
        } catch (error: any) {
            throw new Error(error?.message || String(error));
        }
    }

    // =========================================================================
    // 프로세스 컴포넌트 패키지(zip) export / import
    // - 프로세스 + 에이전트 + 스킬(+폼/DMN)을 하나의 표준 zip 으로 묶고 푸는 단일 경로.
    // - 마켓플레이스 등록/설치, 파일 내보내기/가져오기가 공통으로 사용한다.
    // =========================================================================

    /** 짧은 충돌 회피용 접미사. */
    private _shortUuid(): string {
        if (typeof crypto !== 'undefined' && (crypto as any).randomUUID) {
            return (crypto as any).randomUUID().split('-')[0];
        }
        return Math.random().toString(36).slice(2, 10);
    }

    /** 현재 테넌트에 해당 id 의 프로세스 정의가 존재하는지. */
    async hasProcessDefinition(defId: string): Promise<boolean> {
        try {
            const existing = await storage.getObject('proc_def', { match: { id: String(defId).toLowerCase() } });
            return !!existing;
        } catch (e) {
            return false;
        }
    }

    /**
     * 포터블 에이전트 스펙 배열로 users(is_agent=true) 행을 생성/재사용한다.
     * username/role 정규화 매칭으로 기존 테넌트 에이전트를 재사용하고, 없으면 신규 생성한다.
     * putAgent 가 내부적으로 replaceAgentSkills 로 agent_skills·users.skills 를 동기화한다.
     * (saveGeneratedProcessArtifacts 의 에이전트 처리 로직을 추출·공용화한 것)
     */
    async ensureAgentsFromSpecs(
        specs: any[],
        agentMapping?: Record<string, { action?: 'create' | 'skip' | 'existing'; existingId?: string }>
    ): Promise<{ created: string[]; warnings: string[] }> {
        const created: string[] = [];
        const warnings: string[] = [];
        if (!Array.isArray(specs) || specs.length === 0) return { created, warnings };

        let existingAgents: any[] = [];
        try {
            existingAgents = (await storage.list('users', { match: { is_agent: true, tenant_id: window.$tenantName } })) || [];
        } catch (e) {
            /* best-effort */
        }
        const norm = (s: any) =>
            String(s || '')
                .trim()
                .toLowerCase()
                .replace(/\s+/g, '');

        for (const a of specs) {
            try {
                const name = a.name || a.username;
                const role = a.role || '';
                // agentMapping: 역할/이름 키로 'skip' 지정 시 생성 건너뜀.
                if (agentMapping) {
                    const key = String(role || name || '').toLowerCase();
                    const decision = agentMapping[key];
                    if (decision && decision.action === 'skip') continue;
                    if (decision && decision.action === 'existing' && decision.existingId) {
                        created.push(decision.existingId);
                        continue;
                    }
                }
                const dup = existingAgents.find(
                    (u: any) => (name && norm(u.username) === norm(name)) || (role && norm(u.role) === norm(role))
                );
                const agentId =
                    dup?.id ||
                    a.id ||
                    (typeof crypto !== 'undefined' && (crypto as any).randomUUID
                        ? (crypto as any).randomUUID()
                        : `agent_${Date.now()}_${created.length}`);
                const skills = Array.isArray(a.skills)
                    ? a.skills
                    : typeof a.skills === 'string'
                        ? a.skills
                            .split(',')
                            .map((s: string) => s.trim())
                            .filter(Boolean)
                        : [];
                const agentPayload = {
                    id: agentId,
                    name,
                    role,
                    goal: a.goal || '',
                    persona: a.persona || '',
                    tools: a.tools || '',
                    endpoint: null,
                    description: a.description || null,
                    skills,
                    model: a.model || null,
                    isAgent: true,
                    type: 'agent',
                    alias: a.alias || null
                };
                await this.putAgent(agentPayload);
                created.push(agentId);
                // 사이드바 AgentList 가 즉시 반영되도록 알림 (신규는 추가, 기존 재사용은 갱신).
                EventBus.emit(dup ? 'agentUpdated' : 'agentAdded', agentPayload);
            } catch (e: any) {
                warnings.push(`agent '${a?.username || a?.name}' 생성 실패: ${e?.message || e}`);
            }
        }
        return { created, warnings };
    }

    /** 스킬 파일을 zip(ArrayBuffer)으로 받아온다(백엔드 /skills/{name}/export). */
    async fetchSkillExportZip(skillName: string): Promise<ArrayBuffer | null> {
        try {
            const resp = await deepagentsApi.get(`/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/export`, {
                params: { tenant_id: window.$tenantName },
                responseType: 'arraybuffer',
                // deepagents 미기동/지연 시 export 전체가 멈추지 않도록 타임아웃.
                timeout: 15000
            });
            return resp.data as ArrayBuffer;
        } catch (e) {
            console.warn('[exportProcessComponent] 스킬 export 실패(건너뜀):', skillName, e);
            return null;
        }
    }

    /**
     * 프로세스 정의를 표준 컴포넌트 패키지(zip Blob)로 export 한다.
     * @param defId 프로세스 정의 id
     * @param arcvId 특정 버전 스냅샷(proc_def_version.arcv_id). 없으면 실행용 버전 해석(prod→major→minor→현재).
     * @param meta 마켓플레이스 메타(description/category/tags/author/thumbnail). 파일 export 시 생략 가능.
     */
    async exportProcessComponent(
        defId: string,
        arcvId?: string,
        meta?: {
            description?: string;
            category?: { mega?: string; major?: string } | string;
            tags?: string[] | string;
            author?: { name?: string; uid?: string };
            thumbnail?: { data: ArrayBuffer | Uint8Array | Blob; ext?: string } | null;
        }
    ): Promise<{ blob: Blob; manifest: any }> {
        const { buildPackage, sanitizeDefinition, collectSkillNames } = await import('@/utils/processComponentPackage');

        const lowerId = String(defId).toLowerCase();
        const procDef: any = await storage.getObject('proc_def', { match: { id: lowerId } });
        if (!procDef) throw new Error(`프로세스 정의를 찾을 수 없습니다: ${defId}`);

        // 1) 버전/정의/BPMN 해석
        let definition: any = procDef.definition;
        let bpmn: string | null = procDef.bpmn || null;
        let version = '1.0';
        let versionTag: string | null = null;
        let sourceArcvId: string | null = null;

        if (arcvId) {
            const row: any = await storage.getObject('proc_def_version', { match: { arcv_id: arcvId } });
            if (row) {
                definition = row.definition ?? definition;
                bpmn = row.snapshot ?? bpmn;
                version = row.version ?? version;
                versionTag = row.version_tag ?? null;
                sourceArcvId = row.arcv_id;
            }
        } else {
            const resolved = await this.getExecutionDefinition(lowerId);
            if (resolved) {
                definition = resolved.definition ?? definition;
                bpmn = resolved.bpmn ?? bpmn;
                if (resolved.version) {
                    version = resolved.version;
                    versionTag = resolved.version_tag ?? null;
                    sourceArcvId = `${lowerId}_${resolved.version}`;
                }
            }
        }
        if (!definition) throw new Error('프로세스 정의(JSON)가 비어 있어 export 할 수 없습니다.');

        const componentId = procDef.id;
        const sanitized = sanitizeDefinition(definition, componentId);

        // 2) 폼 수집
        let forms: any[] = [];
        try {
            forms =
                (await storage.list('form_def', {
                    match: { proc_def_id: lowerId, tenant_id: window.$tenantName }
                })) || [];
        } catch (e) {
            forms = [];
        }
        const formEntries = forms.map((f: any) => ({
            id: f.id,
            activity_id: f.activity_id,
            html: f.html,
            fields_json: f.fields_json ?? null
        }));

        // 3) 에이전트 수집 — 정의가 참조하는 역할/이름에 매칭되는 tenant 에이전트를 포터블 스펙으로 축소
        let agentSpecs: any[] = [];
        try {
            const users: any[] = (await storage.list('users', { match: { is_agent: true, tenant_id: window.$tenantName } })) || [];
            const { collectAgentRefs } = await import('@/utils/processComponentPackage');
            const refs = new Set(collectAgentRefs(sanitized).map((r) => r.toLowerCase()));
            const norm = (s: any) =>
                String(s || '')
                    .trim()
                    .toLowerCase();
            const matched = users.filter(
                (u: any) => refs.has(norm(u.id)) || refs.has(norm(u.role)) || refs.has(norm(u.username)) || refs.has(norm(u.alias))
            );
            agentSpecs = matched.map((u: any) => ({
                username: u.username,
                role: u.role || '',
                alias: u.alias || null,
                goal: u.goal || '',
                persona: u.persona || '',
                model: u.model || null,
                tools: u.tools || '',
                skills:
                    typeof u.skills === 'string'
                        ? u.skills
                            .split(',')
                            .map((s: string) => s.trim())
                            .filter(Boolean)
                        : Array.isArray(u.skills)
                            ? u.skills
                            : [],
                description: u.description || null
            }));
        } catch (e) {
            agentSpecs = [];
        }

        // 4) 스킬 수집 — 정의·에이전트가 참조하는 스킬 파일을 백엔드에서 zip 으로 받아 동봉
        const skillNames = collectSkillNames(sanitized, agentSpecs);
        const skillPacks: Array<{ name: string; nestedZip: ArrayBuffer }> = [];
        for (const name of skillNames) {
            const zipBuf = await this.fetchSkillExportZip(name);
            if (zipBuf) skillPacks.push({ name, nestedZip: zipBuf });
        }

        // 5) 메타 정규화
        const category =
            typeof meta?.category === 'string'
                ? { mega: meta.category.split('/')[0], major: meta.category.split('/')[1] }
                : meta?.category || {};
        const tags = Array.isArray(meta?.tags)
            ? meta?.tags
            : typeof meta?.tags === 'string'
                ? (meta?.tags as string)
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean)
                : [];
        let author = meta?.author;
        if (!author) {
            try {
                const u = await this.getUserInfo();
                author = { name: u?.name, uid: u?.uid };
            } catch (e) {
                /* ignore */
            }
        }

        return await buildPackage({
            componentId,
            name: procDef.name,
            version,
            sourceArcvId,
            versionTag,
            description: meta?.description ?? '',
            category,
            tags,
            author,
            definition: sanitized,
            bpmn,
            forms: formEntries,
            agents: agentSpecs,
            skills: skillPacks,
            thumbnail: meta?.thumbnail ?? null
        });
    }

    /**
     * 표준 컴포넌트 패키지(zip)를 현재 테넌트로 import 한다(단일 경로).
     * 파일 가져오기·마켓플레이스 설치·업데이트가 모두 이 함수를 호출한다.
     * @param zipData 패키지 zip
     * @param opts.mode 'install'(신규/충돌 시 복제) | 'update'(targetDefId 갱신)
     */
    async importProcessComponent(
        zipData: ArrayBuffer | Uint8Array | Blob,
        opts: {
            mode?: 'install' | 'update';
            targetDefId?: string;
            versionTag?: string;
            parentVersion?: string;
            agentMapping?: Record<string, { action?: 'create' | 'skip' | 'existing'; existingId?: string }>;
        } = {}
    ): Promise<any> {
        const { parsePackage } = await import('@/utils/processComponentPackage');
        const parsed = await parsePackage(zipData);
        const manifest = parsed.manifest;
        const mode = opts.mode || 'install';

        const report: any = {
            componentId: manifest.componentId,
            name: manifest.name,
            version: manifest.version,
            newDefId: '',
            forms: 0,
            agents: [] as string[],
            skills: [] as string[],
            skillsSkipped: [] as string[],
            warnings: [] as string[]
        };

        // 1) 대상 defId 결정
        let newDefId = manifest.componentId;
        if (mode === 'update' && opts.targetDefId) {
            newDefId = opts.targetDefId;
        } else {
            let collides = false;
            try {
                const existing = await storage.getObject('proc_def', withTenantMatch({ match: { id: manifest.componentId } }));
                collides = !!existing;
            } catch (e) {
                collides = false;
            }
            if (collides) {
                newDefId = `${manifest.componentId}_${this._shortUuid()}`;
            }
        }
        report.newDefId = newDefId;

        // 2) 정의의 processDefinitionId 재작성(복제된 경우)
        const definition = { ...parsed.definition, processDefinitionId: newDefId };

        // 3) proc_def + proc_def_version 저장(기존 putRawDefinition 경로 재사용)
        try {
            await this.putRawDefinition(parsed.bpmn ?? null, newDefId, {
                name: manifest.name,
                type: 'bpmn',
                definition,
                version: manifest.version,
                version_tag: opts.versionTag || (mode === 'install' ? 'published' : 'major'),
                message: `Imported from package ${manifest.componentId}@${manifest.version}`,
                ...(mode === 'update' && opts.parentVersion ? { parent_version: opts.parentVersion } : {})
            });
        } catch (e: any) {
            throw new Error('프로세스 정의 저장 실패: ' + (e?.message || e));
        }

        // 4) 폼 저장
        for (const form of parsed.forms) {
            try {
                await storage.putObject(
                    'form_def',
                    {
                        id: form.id,
                        proc_def_id: newDefId,
                        activity_id: form.activity_id,
                        html: form.html ?? '',
                        fields_json: form.fields_json ?? null,
                        tenant_id: window.$tenantName
                    },
                    { onConflict: 'id,tenant_id' }
                );
                report.forms += 1;
            } catch (e: any) {
                report.warnings.push(`form '${form.id}' 저장 실패: ${e?.message || e}`);
            }
        }

        // 5) 에이전트 생성/매핑
        try {
            const { created, warnings } = await this.ensureAgentsFromSpecs(parsed.agents, opts.agentMapping);
            report.agents = created;
            report.warnings.push(...warnings);
        } catch (e: any) {
            report.warnings.push(`에이전트 처리 실패: ${e?.message || e}`);
        }

        // 6) 스킬 업로드(파일) + 등록(tenant_skills). 409(이미 존재)는 재사용으로 간주.
        const registeredSkills: string[] = [];
        for (const skill of parsed.skills) {
            const file = new File([skill.zipBlob], `${skill.name}.zip`, { type: 'application/zip' });
            try {
                await this.uploadSkills({ type: 'file', file, skipRegister: true });
                report.skills.push(skill.name);
                registeredSkills.push(skill.name);
            } catch (e: any) {
                const msg = String(e?.message || e);
                if (msg.includes('409') || msg.toLowerCase().includes('already exists')) {
                    report.skillsSkipped.push(skill.name);
                    registeredSkills.push(skill.name); // 이름은 등록 유지
                } else {
                    report.warnings.push(`skill '${skill.name}' 업로드 실패: ${msg}`);
                }
            }
        }
        if (registeredSkills.length > 0) {
            try {
                await this.saveSkills(registeredSkills);
                // 사이드바 SkillList 가 즉시 반영되도록 알림 (tenant_skills realtime 이 지연/비활성인 경우 대비).
                EventBus.emit('skillsAdded', registeredSkills);
            } catch (e: any) {
                report.warnings.push(`skills 등록 실패: ${e?.message || e}`);
            }
        }

        // 7) 프로세스 정의 체계도(맵) 갱신
        try {
            const mega = manifest.category?.mega;
            const major = manifest.category?.major;
            if (mega && major) {
                const newProcessMap = {
                    mega_proc_list: [
                        {
                            id: mega,
                            name: mega,
                            major_proc_list: [
                                {
                                    id: major,
                                    name: major,
                                    sub_proc_list: [{ id: newDefId, name: manifest.name }]
                                }
                            ]
                        }
                    ]
                };
                const existed = await this.getProcessDefinitionMap();
                const merged = await this.mergeProcessMaps(existed, newProcessMap);
                await this.putProcessDefinitionMap(merged);
            }
        } catch (e: any) {
            report.warnings.push(`프로세스 맵 갱신 실패: ${e?.message || e}`);
        }

        return report;
    }

    // ---- 마켓플레이스: 패키지 기반 등록/설치 --------------------------------

    private _marketplaceBucket() {
        return window.$supabase.storage.from('process-components');
    }

    /**
     * 프로세스 정의를 컴포넌트 패키지로 export 해 Storage 버킷에 올리고,
     * proc_def_marketplace 에 버전 메타 행을 등록한다.
     * 같은 id+version 재등록은 유니크 인덱스로 차단된다("버전을 올리세요").
     */
    async publishProcessComponent(
        defId: string,
        arcvId: string | undefined,
        meta: {
            name?: string;
            description?: string;
            category?: { mega?: string; major?: string } | string;
            tags?: string[] | string;
            image?: string | null;
        }
    ): Promise<any> {
        const user = await this.getUserInfo();
        if (!user || !user.uid) throw new Error('User not found');

        // 썸네일(base64) 을 패키지 assets 에도 동봉(선택).
        let thumbnail: any = null;
        if (meta.image && typeof meta.image === 'string' && meta.image.startsWith('data:')) {
            try {
                const commaIdx = meta.image.indexOf(',');
                const b64 = meta.image.slice(commaIdx + 1);
                const bin = atob(b64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
                const mime = meta.image.slice(5, meta.image.indexOf(';'));
                const ext = mime.split('/')[1] || 'png';
                thumbnail = { data: bytes, ext };
            } catch (e) {
                /* 썸네일 동봉 실패는 무시 */
            }
        }

        const { blob, manifest } = await this.exportProcessComponent(defId, arcvId, {
            description: meta.description,
            category: meta.category,
            tags: meta.tags,
            author: { name: user.name, uid: user.uid },
            thumbnail
        });

        const category =
            typeof meta.category === 'string'
                ? meta.category
                : meta.category
                    ? `${meta.category.mega || ''}/${meta.category.major || ''}`
                    : '';
        const tagsStr = Array.isArray(meta.tags) ? meta.tags.join(',') : meta.tags || '';

        // 중복 버전 사전 체크(친절한 에러 메시지).
        try {
            const dup = await storage.getObject('proc_def_marketplace', {
                match: { id: manifest.componentId, version: manifest.version }
            });
            if (dup) {
                throw new Error(`이미 등록된 버전입니다: ${manifest.componentId} v${manifest.version}. 버전을 올린 뒤 다시 등록하세요.`);
            }
        } catch (e: any) {
            if (e?.message && e.message.includes('이미 등록된 버전')) throw e;
            /* 조회 실패는 통과(등록 시 유니크 인덱스가 최종 방어) */
        }

        // 1) Storage 업로드
        const packagePath = `${manifest.componentId}/${manifest.version}.zip`;
        const { error: upErr } = await this._marketplaceBucket().upload(packagePath, blob, {
            cacheControl: '3600',
            upsert: false,
            contentType: 'application/zip'
        });
        if (
            upErr &&
            !String(upErr.message || '')
                .toLowerCase()
                .includes('exists')
        ) {
            throw new Error('패키지 업로드 실패: ' + (upErr.message || upErr));
        }

        // 2) 메타 행 insert(버전별 신규 행)
        const row: any = {
            id: manifest.componentId,
            name: meta.name || manifest.name,
            definition: manifest && (await this._readPackageDefinition(blob)),
            bpmn: await this._readPackageBpmn(blob),
            description: meta.description || '',
            category,
            tags: tagsStr,
            author_name: user.name,
            author_uid: user.uid,
            image: meta.image || null,
            version: manifest.version,
            package_path: packagePath,
            source_arcv_id: manifest.sourceArcvId || null,
            manifest
        };
        try {
            await storage.putObject('proc_def_marketplace', row);
        } catch (e: any) {
            const msg = String(e?.message || e);
            if (msg.includes('proc_def_marketplace_id_version_uq') || msg.toLowerCase().includes('duplicate') || msg.includes('23505')) {
                throw new Error(`이미 등록된 버전입니다: ${manifest.componentId} v${manifest.version}. 버전을 올린 뒤 다시 등록하세요.`);
            }
            throw new Error('마켓플레이스 등록 실패: ' + msg);
        }
        return { manifest, packagePath };
    }

    /** 패키지 blob 에서 정의 JSON 을 읽어 미리보기/검색용 컬럼에 저장한다. */
    private async _readPackageDefinition(blob: Blob): Promise<any> {
        try {
            const { parsePackage } = await import('@/utils/processComponentPackage');
            const parsed = await parsePackage(blob);
            return parsed.definition;
        } catch (e) {
            return null;
        }
    }

    private async _readPackageBpmn(blob: Blob): Promise<string | null> {
        try {
            const { parsePackage } = await import('@/utils/processComponentPackage');
            const parsed = await parsePackage(blob);
            return parsed.bpmn;
        } catch (e) {
            return null;
        }
    }

    /**
     * 마켓플레이스 항목을 현재 테넌트에 설치한다(표준 import 경로).
     * package_path 가 있으면 zip 다운로드 후 import, 없으면(레거시) 메모리에서 패키지를 합성한다.
     */
    async installProcessComponent(entry: any, tenantId?: string): Promise<any> {
        let zipData: ArrayBuffer;
        if (entry.package_path) {
            const { data, error } = await this._marketplaceBucket().download(entry.package_path);
            if (error || !data) throw new Error('패키지 다운로드 실패: ' + (error?.message || 'no data'));
            zipData = await data.arrayBuffer();
            await recordFileDownload({
                bucket: 'process-components',
                path: entry.package_path,
                fileName: entry.name || entry.package_path,
                action: DOWNLOAD_ACTIONS.DOWNLOAD,
                metadata: { source: 'ProcessGPTBackend.installProcessComponent' }
            });
        } else {
            const blob = await this.synthesizeLegacyPackage(entry);
            zipData = await blob.arrayBuffer();
        }

        const report = await this.importProcessComponent(zipData, { mode: 'install', versionTag: 'published' });

        // import_count 증가(특정 행 우선, 없으면 id 기준)
        try {
            if (entry.uuid) {
                await window.$supabase
                    .from('proc_def_marketplace')
                    .update({ import_count: (entry.import_count || 0) + 1 })
                    .eq('uuid', entry.uuid);
            }
        } catch (e) {
            /* best-effort */
        }

        // 설치 추적 기록(best-effort)
        try {
            await storage.putObject(
                'installed_components',
                {
                    tenant_id: tenantId || window.$tenantName,
                    component_id: entry.id,
                    marketplace_uuid: entry.uuid || null,
                    installed_version: entry.version || report.version || '0',
                    local_proc_def_id: report.newDefId,
                    updated_at: new Date().toISOString()
                },
                { onConflict: 'tenant_id,local_proc_def_id' }
            );
        } catch (e) {
            report.warnings.push('설치 추적 기록 실패(무시): ' + ((e as any)?.message || e));
        }

        return report;
    }

    /**
     * 레거시 마켓플레이스 행(패키지 없음)을 메모리에서 표준 패키지로 합성한다.
     * definition + bpmn + form_def_marketplace 만 담고 에이전트/스킬은 비운다.
     */
    async synthesizeLegacyPackage(entry: any): Promise<Blob> {
        const { buildPackage } = await import('@/utils/processComponentPackage');

        // 전체 행(정의/bpmn) 조회
        const full: any = entry.definition ? entry : await storage.getObject('proc_def_marketplace', { match: { uuid: entry.uuid } });
        if (!full || !full.definition) throw new Error('레거시 마켓플레이스 정의를 찾을 수 없습니다.');

        // 폼 수집(form_def_marketplace)
        let forms: any[] = [];
        try {
            forms = (await storage.list('form_def_marketplace', { match: { proc_def_id: full.id } })) || [];
        } catch (e) {
            forms = [];
        }
        const formEntries = forms.map((f: any) => ({
            id: f.id,
            activity_id: f.activity_id,
            html: f.html,
            fields_json: f.fields_json ?? null
        }));

        const cat = typeof full.category === 'string' ? full.category : '';
        const category = { mega: cat.split('/')[0], major: cat.split('/')[1] };

        const { blob } = await buildPackage({
            componentId: full.id,
            name: full.name,
            version: entry.version || '0',
            description: full.description || '',
            category,
            tags:
                typeof full.tags === 'string'
                    ? full.tags
                        .split(',')
                        .map((s: string) => s.trim())
                        .filter(Boolean)
                    : [],
            author: { name: full.author_name, uid: full.author_uid },
            definition: full.definition,
            bpmn: full.bpmn || null,
            forms: formEntries,
            agents: [],
            skills: []
        });
        return blob;
    }

    /** major.minor 형태 버전 비교. a>b → 1, a<b → -1, 같음 → 0. */
    private _compareVersion(a?: string, b?: string): number {
        const pa = String(a || '0')
            .split('.')
            .map((v) => parseInt(v, 10) || 0);
        const pb = String(b || '0')
            .split('.')
            .map((v) => parseInt(v, 10) || 0);
        const len = Math.max(pa.length, pb.length);
        for (let i = 0; i < len; i += 1) {
            const av = pa[i] ?? 0;
            const bv = pb[i] ?? 0;
            if (av !== bv) return av > bv ? 1 : -1;
        }
        return 0;
    }

    /** 현재 테넌트에 설치된 컴포넌트 목록. */
    async listInstalledComponents(tenantId?: string): Promise<any[]> {
        try {
            const { data, error } = await window.$supabase
                .from('installed_components')
                .select('*')
                .eq('tenant_id', tenantId || window.$tenantName);
            if (error) {
                console.error('[백엔드] listInstalledComponents 오류:', error);
                return [];
            }
            return data || [];
        } catch (e) {
            console.error('[백엔드] listInstalledComponents 오류:', e);
            return [];
        }
    }

    /**
     * 설치된 컴포넌트 중 마켓플레이스 최신 버전이 더 높은 항목을 반환한다.
     * 각 항목: { component_id, local_proc_def_id, installed_version, latest }
     */
    async checkComponentUpdates(tenantId?: string): Promise<any[]> {
        try {
            const installed = await this.listInstalledComponents(tenantId);
            if (!installed || installed.length === 0) return [];

            const ids = Array.from(new Set(installed.map((i: any) => i.component_id)));
            const { data: latestRows, error } = await window.$supabase
                .from('proc_def_marketplace_latest')
                .select('uuid, id, name, version, package_path, category, import_count, image')
                .in('id', ids);
            if (error) {
                console.error('[백엔드] checkComponentUpdates 오류:', error);
                return [];
            }
            const latestById: Record<string, any> = {};
            for (const row of latestRows || []) latestById[row.id] = row;

            const updates: any[] = [];
            for (const inst of installed) {
                const latest = latestById[inst.component_id];
                if (!latest || !latest.version) continue;
                if (this._compareVersion(latest.version, inst.installed_version) > 0) {
                    updates.push({
                        component_id: inst.component_id,
                        local_proc_def_id: inst.local_proc_def_id,
                        installed_version: inst.installed_version,
                        latest
                    });
                }
            }
            return updates;
        } catch (e) {
            console.error('[백엔드] checkComponentUpdates 오류:', e);
            return [];
        }
    }

    /**
     * 설치된 컴포넌트를 마켓플레이스 최신 버전으로 업그레이드한다.
     * 새 proc_def_version 행에 parent_version(이전 설치 버전)을 연결하고 installed_components 를 갱신한다.
     * 실행 중 인스턴스는 버전을 고정하고 있어 영향받지 않는다.
     */
    async updateInstalledComponent(update: any, tenantId?: string): Promise<any> {
        const latest = update.latest;
        if (!latest) throw new Error('업데이트 대상 최신 버전 정보가 없습니다.');

        let zipData: ArrayBuffer;
        if (latest.package_path) {
            const { data, error } = await this._marketplaceBucket().download(latest.package_path);
            if (error || !data) throw new Error('패키지 다운로드 실패: ' + (error?.message || 'no data'));
            zipData = await data.arrayBuffer();
            await recordFileDownload({
                bucket: 'process-components',
                path: latest.package_path,
                fileName: latest.name || latest.package_path,
                action: DOWNLOAD_ACTIONS.DOWNLOAD,
                metadata: { source: 'ProcessGPTBackend.updateInstalledComponent' }
            });
        } else {
            const blob = await this.synthesizeLegacyPackage(latest);
            zipData = await blob.arrayBuffer();
        }

        const report = await this.importProcessComponent(zipData, {
            mode: 'update',
            targetDefId: update.local_proc_def_id,
            versionTag: 'published',
            parentVersion: update.installed_version
        });

        try {
            await window.$supabase
                .from('installed_components')
                .update({ installed_version: latest.version, updated_at: new Date().toISOString() })
                .eq('tenant_id', tenantId || window.$tenantName)
                .eq('local_proc_def_id', update.local_proc_def_id);
        } catch (e) {
            report.warnings.push('설치 추적 갱신 실패(무시): ' + ((e as any)?.message || e));
        }

        return report;
    }

    /**
     * proc_def 행 복제만 담당한다 — proc_map(체계도) 등록은 하지 않으므로
     * 계층도 반영이 필요하면 호출부에서 별도로 처리해야 한다 (예: NewProcessDialog.updateProcMap).
     */
    async duplicateLocalProcess(
        sourceId: string,
        newName: string,
        bpmn: string,
        definition?: any
    ): Promise<{ success: boolean; newId: string }> {
        try {
            // Generate new ID from source ID with _copy suffix
            let newId = `${sourceId}_copy`;
            let counter = 1;

            // Check if ID already exists and find unique ID
            let existing = await storage.getObject('proc_def', { match: { id: newId } });
            while (existing) {
                newId = `${sourceId}_copy${counter++}`;
                existing = await storage.getObject('proc_def', { match: { id: newId } });
            }

            // Create new process definition
            const newProcDef = {
                id: newId,
                name: newName,
                bpmn: bpmn,
                definition: definition || null,
                owner: localStorage.getItem('uid') || null,
                type: 'bpmn',
                isdeleted: false
            };

            await storage.putObject('proc_def', newProcDef, { onConflict: 'id,tenant_id' });

            return {
                success: true,
                newId: newId
            };
        } catch (error) {
            console.error('Failed to duplicate local process:', error);
            throw new Error(error.message);
        }
    }

    async getTaskLog(taskId: string, callback: (payload: any) => void) {
        try {
            const channelName = `todolist_${taskId}_${Date.now()}`;
            const subscription = await storage.watch(
                'todolist',
                channelName,
                (payload) => {
                    if (payload && payload.new && (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE')) {
                        const task = payload.new;
                        if (callback) {
                            callback(task);
                        }
                    }
                },
                {
                    filter: `id=eq.${taskId}`
                }
            );

            return subscription;
        } catch (error) {
            console.error('Error in getTaskLog:', error);
            throw new Error(error.message);
        }
    }

    async saveTask(id: string, name: string, type: string, json: any) {
        console.warn('method is not implemented only use PalModeBackend');
        return null;
    }

    async getRefForm(taskId: string) {
        try {
            const refForms = [];
            const workItem = await storage.getObject('todolist', { match: { id: taskId } });

            if (workItem && workItem.proc_def_id && workItem.reference_ids && workItem.reference_ids.length > 0) {
                const formPromises = workItem.reference_ids.map(async (referenceId: string) => {
                    const { data, error } = await window.$supabase
                        .from('todolist')
                        .select('*')
                        .eq('proc_inst_id', workItem.proc_inst_id)
                        .eq('activity_id', referenceId)
                        .eq('status', 'DONE')
                        .order('updated_at', { ascending: false })
                        .limit(1);

                    if (error) {
                        console.log(error);
                        return null;
                    }

                    // data는 배열이므로 첫 번째 항목 사용
                    const prevWorkItem = data && data.length > 0 ? data[0] : null;

                    if (prevWorkItem && prevWorkItem.proc_inst_id && prevWorkItem.activity_id && prevWorkItem.tool) {
                        // tool이 'formHandler:'로 시작하는지 확인
                        if (!prevWorkItem.tool.includes('formHandler:')) {
                            return null;
                        }

                        const formId = prevWorkItem.tool.split('formHandler:')[1];
                        if (!formId) {
                            return null;
                        }

                        try {
                            const [form, formData] = await Promise.all([
                                this.getRawDefinition(formId, { type: 'form' }),
                                this.getVariableWithTaskId(workItem.proc_inst_id, prevWorkItem.id, formId)
                            ]);

                            // 폼을 찾지 못한 경우 null 반환
                            if (!form) {
                                return null;
                            }

                            return {
                                name: prevWorkItem.activity_name || '',
                                html: form,
                                formData: formData && formData.valueMap ? formData.valueMap : {}
                            };
                        } catch (error) {
                            console.error(`참조 폼 조회 중 오류 (formId: ${formId}):`, error);
                            return null;
                        }
                    }
                    return null;
                });

                const results = await Promise.all(formPromises);
                refForms.push(...results.filter((result) => result !== null));
            }

            return refForms;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async getTaskList() {
        console.warn('method is not implemented only use PalModeBackend');
        return null;
    }

    //////////////////////////////////////////////////////// PROJECT ////////////////////////////////////////////////////////
    async fetchProjectByStatus(status: string): Promise<any[]> {
        const me = this;
        const list = await storage.list('project', { match: { status: status } });

        if (!list) return [];
        if (!Array.isArray(list)) return [];

        return list.map((item: any) => {
            return me.returnProjectObject(item);
        });
    }

    async putProject(project: any) {
        try {
            return await storage.putObject('project', {
                project_id: project.projectId || this.uuid(),
                name: project.name || 'Untitled Project',
                start_date: project.startDate || new Date().toISOString(),
                end_date: project.endDate || null,
                due_date: project.dueDate || null,
                status: project.status || 'NEW',
                created_date: project.createdDate || new Date().toISOString(),
                user_id: project.userId || localStorage.getItem('email'),
                tenant_id: window.$tenantName
            });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getProjectList(options?: any) {
        try {
            const me = this;
            if (!options) {
                // 기본 정렬
                options = {
                    orderBy: 'updated_at',
                    sort: 'desc',
                    match: {
                        tenant_id: window.$tenantName
                    }
                };
            }

            const lists = await storage.list('project', options);
            if (lists && lists.length > 0) {
                return lists.map((item: any) => {
                    return me.returnProjectObject(item);
                });
            }
            return [];
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getProjectListByStatus(status: string[], options?: any) {
        try {
            const me = this;
            if (!options) options = {};
            if (!status) return [];
            if (status.includes('*')) status = ['NEW', 'RUNNING', 'DONE', 'PENDING', 'IN_PROGRESS'];
            const email = window.localStorage.getItem('email');
            const filter = {
                inArray: {
                    column: 'status',
                    values: status
                },
                orderBy: 'updated_at',
                sort: 'desc',
                range: null,
                like: null,
                match: {
                    tenant_id: window.$tenantName
                }
            };

            if (options) {
                Object.keys(options).forEach((key) => {
                    filter[key] = options[key];
                });
            }
            return await me.getProjectList(filter);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async watchOff(ref: any) {
        try {
            return await storage._watch_off(ref);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }
    async watchProjectList(callback: (payload: any) => void) {
        try {
            return await storage._watch(
                {
                    channel: 'project',
                    table: 'project'
                },
                (payload) => {
                    let obj = payload;
                    if (payload.eventType === 'UPDATE') {
                        obj = { id: payload.old.project_id, value: this.returnProjectObject(payload.new) };
                    } else if (payload.eventType === 'INSERT') {
                        obj = { id: payload.new.project_id, value: this.returnProjectObject(payload.new) };
                    } else if (payload.eventType === 'DELETE') {
                        obj = { id: payload.old.project_id, value: null };
                    }
                    callback(obj);
                }
            );
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getProjectById(projectId: number) {
        try {
            const list = await storage.list('project', { match: { project_id: projectId } });
            const project = list && list.length > 0 ? list[0] : null;
            if (!project) return null;
            return this.returnProjectObject(project);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getTaskDependencyByProjectId(projectId: number) {
        try {
            const list = await storage.list('v_task_dependency', {
                key: `*`,
                orderBy: 'project_id',
                startAt: projectId,
                endAt: projectId
            });

            return list.map((item: any) => {
                return this.returnDependencyObject(item);
            });
        } catch (e) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getTaskDependencyByInstId(instId: number) {
        try {
            const list = await storage.list('v_task_dependency', {
                key: `*`,
                orderBy: 'proc_inst_id',
                startAt: instId,
                endAt: instId
            });

            return list.map((item: any) => {
                return this.returnDependencyObject(item);
            });
        } catch (e) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async putTaskDependency(item: any) {
        try {
            return await storage.putObject('task_dependency', item);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async deleteTaskDependency(id: string) {
        try {
            return await storage.delete('task_dependency', { match: { id: id } });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    // 백엔드로 보낼 날짜 포맷 함수
    formatDateForBackend(date, isEndDate) {
        if (!date) return;
        let year, month, day;

        if (typeof date === 'string' && /^\d{2}-\d{2}-\d{4}$/.test(date)) {
            // '일-월-연도' 형식
            const [d, m, y] = date.split('-');
            year = y;
            month = m.padStart(2, '0');
            day = d.padStart(2, '0');
        } else {
            // Date 객체 또는 ISO 문자열 등
            const d = new Date(date);
            year = d.getFullYear();
            month = String(d.getMonth() + 1).padStart(2, '0');
            day = String(d.getDate()).padStart(2, '0');
        }

        const time = isEndDate ? '23:59:59' : '00:00:00';
        return `${year}-${month}-${day}T${time}.000Z`;
    }

    async isColumnValueExists(table: string, key: string, value: string) {
        try {
            return !!(await storage.list(table, {
                orderBy: key,
                startAt: value,
                endAt: value,
                maybeSingle: true
            }));
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    private returnProjectObject(item: any) {
        return {
            projectId: item.project_id,
            name: item.name,
            startDate: item.start_date,
            endDate: item.end_date,
            dueDate: item.due_date,
            createdDate: item.created_date,
            status: item.status,
            tenantId: item.tenant_id,
            updatedAt: item.updated_at
        };
    }

    private returnInstanceObject(item: any) {
        if (!item || !item.proc_inst_id) return null;
        return {
            instId: item.proc_inst_id,
            defId: item.proc_def_id,
            defVersion: item.proc_def_version,
            name: item.proc_inst_name,
            projectId: item.project_id,
            currentActivityIds: item.current_activity_ids,
            participants: item.participants,
            roleBindings: item.role_bindings,
            variables_data: item.variables_data,
            status: item.status,
            tenantId: item.tenant_id,
            startDate: item.start_date,
            endDate: item.end_date,
            dueDate: item.due_date,
            updatedAt: item.updated_at,
            is_deleted: item.is_deleted,
            deleted_at: item.deleted_at,
            parent_proc_inst_id: item.parent_proc_inst_id,
            root_proc_inst_id: item.root_proc_inst_id,
            execution_scope: item.execution_scope,
            version: item.version,
            version_tag: item.version_tag
        };
    }

    private returnWorkItemObject(item: any) {
        return {
            defId: item.proc_def_id,
            instId: item.proc_inst_id,
            rootInstId: item.root_proc_inst_id || item.proc_inst_id,
            taskId: item.id,
            startDate: item.start_date,
            endDate: item.end_date,
            dueDate: item.due_date,
            status: item.status,
            name: item.activity_name,
            tool: item.tool || '',
            tracingTag: item.activity_id || '',
            description: item.description || '',
            endpoint: item.user_id,
            username: item.username,
            assignees: item.assignees || [],
            adhoc: item.adhoc || false,
            referenceIds: item.reference_ids || [],
            projectId: item.project_id || null,
            updatedAt: item.updated_at,
            log: item.log || '',
            task: item,
            version_tag: item.version_tag || null,
            version: item.version || null
        };
    }

    private returnDependencyObject(item: any) {
        return {
            ...item,
            lagTime: item.lag_time,
            leadTime: item.lead_time,
            createdDate: item.created_date,
            taskId: item.task_id,
            dependsId: item.depends_id,
            projectId: item.project_id,
            procInstId: item.proce_inst_id
        };
    }

    async getMCPTools() {
        try {
            const response = await axios.get('/completion/mcp-tools');
            return response.data;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async getMCPByTenant() {
        try {
            const tenantId = window.$tenantName;
            const mcp = await storage.getString('tenants', { match: { id: tenantId }, column: 'mcp' });
            return mcp;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    convertKeysToCamelCase(obj: any): any {
        if (typeof obj !== 'object' || obj === null) {
            return obj;
        }

        if (Array.isArray(obj)) {
            return obj.map((item) => this.convertKeysToCamelCase(item));
        }

        return Object.keys(obj).reduce((acc: any, key: string) => {
            const camelCaseKey = key.replace(/_([a-z])/g, (g) => g[1].toUpperCase());
            acc[camelCaseKey] = this.convertKeysToCamelCase(obj[key]);
            return acc;
        }, {});
    }

    async setMCPByTenant(mcp: any) {
        try {
            const tenantId = window.$tenantName;
            await storage.putObject('tenants', { id: tenantId, mcp: mcp });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    /**
     * 결정론적 코드 / 보상(undo) 코드 목록. 프로세스명·액티비티명까지 붙여 돌려준다.
     *
     * 같은 (proc_def_id, activity_id) 로 비활성 이력 행이 여러 개 쌓인다. 실행 런타임
     * (deepagents `try_deterministic_execution`, completion `fetch_mcp_python_code`) 과 같은 기준으로
     * **가장 최근 행 한 건**만 남긴다. 양쪽이 서로 다른 행을 보면 화면에서 고친 코드가 실행되지 않는다.
     */
    async getDeterministicCodeList() {
        const supabase = window.$supabase;
        const { data, error } = await supabase
            .from('mcp_python_code')
            .select(MCP_PYTHON_CODE_COLUMNS)
            .eq('tenant_id', window.$tenantName)
            .order('created_at', { ascending: false });
        if (error) throw new Error(error.message);

        const latestByKey = new Map<string, any>();
        (data || []).forEach((row: any) => {
            const key = `${row.proc_def_id}::${row.activity_id}`;
            if (!latestByKey.has(key)) latestByKey.set(key, row);
        });
        const rows = [...latestByKey.values()];

        const { processNames, activityNames, activityList } = await this.getProcessActivityNames(rows.map((row) => row.proc_def_id));
        return rows.map((row) => ({
            id: row.id,
            procDefId: row.proc_def_id,
            procDefName: processNames[row.proc_def_id] || row.proc_def_id,
            activityId: row.activity_id,
            activityName: activityNames[`${row.proc_def_id}::${row.activity_id}`] || row.activity_id,
            code: row.code || '',
            compensation: row.compensation || '',
            parameters: row.parameters || null,
            deactivatedAt: row.deactivated_at,
            deactivatedReason: row.deactivated_reason,
            createdAt: row.created_at,
            // 같은 프로세스의 다른 액티비티들. 자기 자신은 앞 단계가 될 수 없어 뺀다.
            activityOptions: (activityList[row.proc_def_id] || []).filter((activity) => activity.id !== row.activity_id)
        }));
    }

    /**
     * 결정론적 코드 / 보상 코드 / 파라미터 스펙 수정.
     *
     * 빈 문자열은 null 로 넣는다 — 실행 런타임이 `code` 의 truthy 여부로 활성 판정을 하므로,
     * 빈 문자열을 남기면 "코드는 있는데 아무 일도 하지 않는" 행이 되어 조용히 폴백이 막힌다.
     */
    async updateDeterministicCode(id: string, values: { code?: string; compensation?: string; parameters?: any }) {
        const supabase = window.$supabase;
        const payload: Record<string, any> = {};
        if (values.code !== undefined) payload.code = values.code.trim() ? values.code : null;
        if (values.compensation !== undefined) payload.compensation = values.compensation.trim() ? values.compensation : null;
        // parameters 는 jsonb 다. 호출부가 파싱을 마친 객체를 넘긴다 — 문자열을 그대로 넣으면
        // jsonb 문자열 스칼라로 저장되어, 런타임의 `specification.get("parameters")` 가 빈 목록이 된다.
        if (values.parameters !== undefined) payload.parameters = values.parameters ?? null;

        const { error } = await supabase.from('mcp_python_code').update(payload).eq('id', id).eq('tenant_id', window.$tenantName);
        if (error) throw new Error(error.message);
        return { ok: true, ...payload };
    }

    /** proc_def 에서 프로세스명과 액티비티명을 모아 온다. 조회가 실패해도 호출부는 id 로 폴백한다. */
    private async getProcessActivityNames(procDefIds: string[]) {
        const processNames: Record<string, string> = {};
        const activityNames: Record<string, string> = {};
        // 프로세스별 액티비티 목록. 파라미터 편집에서 "앞 액티비티"를 고르는 후보가 된다.
        const activityList: Record<string, { id: string; name: string }[]> = {};
        const uniqueIds = [...new Set(procDefIds.filter(Boolean))];
        if (uniqueIds.length === 0) return { processNames, activityNames, activityList };

        try {
            const supabase = window.$supabase;
            const { data, error } = await supabase
                .from('proc_def')
                .select('id, name, definition')
                .eq('tenant_id', window.$tenantName)
                .in('id', uniqueIds);
            if (error) throw new Error(error.message);

            (data || []).forEach((def: any) => {
                processNames[def.id] = def.name || def.id;
                // 정의 하나가 깨져도 나머지 이름까지 잃지 않도록 행 단위로 막는다.
                try {
                    const definition = typeof def.definition === 'string' ? JSON.parse(def.definition) : def.definition;
                    if (!definition) return;
                    // 서브프로세스 자체도 activity_id 로 지정될 수 있어 함께 담는다.
                    const activities = [
                        ...this.getAllActivitiesFromDefinition(definition),
                        ...(Array.isArray(definition.subProcesses) ? definition.subProcesses : [])
                    ];
                    activityList[def.id] = [];
                    activities.forEach((activity: any) => {
                        if (!activity?.id) return;
                        activityNames[`${def.id}::${activity.id}`] = activity.name || activity.id;
                        activityList[def.id].push({ id: activity.id, name: activity.name || activity.id });
                    });
                } catch (e) {
                    console.warn('[ProcessGPTBackend] 액티비티명 추출 실패(id 로 표시):', def.id, e);
                }
            });
        } catch (e) {
            console.warn('[ProcessGPTBackend] 프로세스 정의 조회 실패(id 로 표시):', e);
        }
        return { processNames, activityNames, activityList };
    }

    async setSchedule(json: any) {
        try {
            const defId = json.proc_def_id;
            const activityId = json.event_id; // 여기서는 여전히 event_id 쓰고 있네?
            const cronExpression = json.cronExpression;
            const tenantId = window.$tenantName;
            const jobName = `${defId}_${activityId}_${tenantId}`;

            // ✅ JSON payload 만들어서 함수로 보냄
            const inputPayload = {
                input: {
                    process_definition_id: defId,
                    activity_id: activityId,
                    process_instance_id: 'new', // 필요하면 하드코딩
                    email: json.email ?? '', // 필요하면 외부에서 받기
                    tenant_id: tenantId
                }
            };

            await storage.callProcedure('register_cron_job', {
                p_job_name: jobName,
                p_cron_expr: cronExpression,
                p_input: inputPayload // 이제 JSONB 하나로!
            });

            console.log(`✅ pg_cron 잡 ${jobName} 등록 완료`);
        } catch (e) {
            throw new Error('setSchedule failed: ' + (e instanceof Error ? e.message : ''));
        }
    }

    async getSchedule(defId: string, eventId: string) {
        try {
            const tenantId = window.$tenantName;
            let jobName = `${defId}_${eventId}_${tenantId}`;
            let result = null;
            if (!defId || !eventId) {
                jobName = null;
                result = await storage.callProcedure('get_cron_jobs');
            } else {
                result = await storage.callProcedure('get_cron_jobs', {
                    p_job_name: jobName
                });
            }

            console.log(`✅ 잡 ${jobName} 조회 결과`, result);
            return result;
        } catch (e) {
            throw new Error('getSchedule failed: ' + (e instanceof Error ? e.message : ''));
        }
    }

    async deleteSchedule(job: any) {
        try {
            const jobName = job.jobname;

            await storage.callProcedure('delete_cron_job', {
                p_job_name: jobName
            });

            console.log(`✅ pg_cron 잡 ${jobName} 삭제 완료`);
        } catch (e) {
            throw new Error('deleteSchedule failed: ' + (e instanceof Error ? e.message : ''));
        }
    }

    async putEvent(newEvent: any) {
        try {
            return await storage.putObject('events', newEvent);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getAgentEvents(taskId: string) {
        return (
            (await storage.list('events', {
                match: { todo_id: taskId },
                inArray: {
                    column: 'event_type',
                    values: [
                        'task_started',
                        'task_completed',
                        'crew_completed',
                        'tool_usage_started',
                        'tool_usage_finished',
                        'human_asked',
                        'human_response',
                        'error',
                        'human_checked',
                        'task_working'
                    ]
                },
                orderBy: 'timestamp'
            })) || []
        );
    }

    async getAgentEventById(eventId: string) {
        return await storage.getObject(`events/${eventId}`, { key: 'id' });
    }

    async getTodoStatus(taskId: string) {
        return await storage.list('todolist', {
            key: 'status, agent_mode, draft_status, feedback, agent_orch, consumer, draft, query',
            match: { id: taskId },
            maybeSingle: true
        });
    }

    async getTodoOutput(taskId: string) {
        return await storage.list('todolist', {
            key: 'output, output_url',
            match: { id: taskId },
            maybeSingle: true
        });
    }

    async watchAgentEvents(taskId: string, callback: (row: any) => void) {
        return await storage._watch(
            {
                // 고정 채널명은 재마운트 시 supabase 의 캐시 채널을 재사용하게 만들어
                // `cannot add postgres_changes callbacks ... after subscribe()` 를 유발한다.
                // 다른 watcher 들과 동일하게 유니크 suffix 를 붙인다.
                channel: `events-${taskId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                event: 'INSERT',
                table: 'events',
                filter: `todo_id=eq.${taskId}`
            },
            (payload: any) => {
                callback(payload.new);
            }
        );
    }

    async watchTodoStatus(taskId: string, callback: (newRow: any, oldRow: any) => void) {
        return await storage._watch(
            {
                channel: `todolist-${taskId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                event: 'UPDATE',
                table: 'todolist',
                filter: `id=eq.${taskId}`
            },
            (payload: any) => {
                callback(payload.new, payload.old);
            }
        );
    }

    async unwatchChannel(ref: any) {
        if (ref) {
            // await 하지 않으면 leave 가 서버에 반영되기 전에 같은 이름으로 재구독되어
            // 'after subscribe()' 오류가 난다.
            await storage._watch_off(ref);
        }
    }

    // 상태 업데이트는 더 이상 사용하지 않음 (status 비사용 정책)

    async getData(path: string, options: any) {
        try {
            // configuration 은 (tenant_id, key) 로 유일하고 SELECT RLS 가 tenant 를 거르지 않는다.
            // key 만으로 조회하면 다른 테넌트 행까지 잡혀 maybeSingle 이 PGRST116 → {} 를 돌려주고,
            // 호출부(조직도 등)는 데이터가 없는 것으로 보고 빈 화면을 그린다.
            if (path === 'configuration') options = withTenantMatch(options);
            return await storage.getObject(path, options);
        } catch (error) {
            throw new Error(error.message);
        }
    }

    /**
     * 채팅 메시지 조회 (페이지네이션 지원)
     *
     * chats 테이블 스키마에는 created_at 같은 정렬 컬럼이 없고 uuid는 랜덤이라
     * messages->>'timeStamp' (ISO 문자열) 기준으로 정렬/커서를 잡는다.
     *
     * options:
     * - size: number (가져올 개수)
     * - sort: 'asc' | 'desc' (기본 'desc' = 최신부터)
     * - orderBy: string (기본 "messages->>timeStamp")
     * - endBefore: string (timeStamp ISO) - 이 값보다 "이전" 메시지들
     * - startAfter: string (timeStamp ISO) - 이 값보다 "이후" 메시지들
     */
    async getMessages(chatRoomId: string, options: any = {}) {
        try {
            const sizeRaw = options?.size ?? options?.limit ?? null;
            const size = Number(sizeRaw);
            const orderBy = (options?.orderBy || `messages->>timeStamp`).toString();
            const sort = (options?.sort || 'desc').toString();

            const listOptions: any = {
                match: { id: chatRoomId },
                orderBy,
                sort
            };
            if (Number.isFinite(size) && size > 0) listOptions.size = size;
            if (options?.endBefore) listOptions.endBefore = options.endBefore;
            if (options?.startAfter) listOptions.startAfter = options.startAfter;
            if (options?.range) listOptions.range = options.range;

            // NOTE: chats 는 tenant_id 로 좁히지 않는다.
            // 이미 room id 로 스코프되고, 방 목록 자체가 테넌트로 걸러진다(getChatRoomList).
            // 반면 SDK 의 persist 재시도 경로는 tenant_id 없이 INSERT 할 수 있어(FK 실패 fallback),
            // 여기서 tenant 를 강제하면 그렇게 저장된 과거 메시지가 통째로 사라진다.
            const messages = await storage.list('chats', listOptions);
            return messages;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async getChatRoom(instId: string) {
        try {
            return await storage.getObject('chat_rooms', { match: { id: instId } });
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async getChatRoomList(path: string) {
        try {
            // 테넌트 필터가 없으면 신규 테넌트에서도 다른 테넌트의 채팅방이 그대로 보인다.
            // 목록 렌더링은 id/name/message/participants 만 쓴다. context(방별 컨텍스트 JSON)는
            // 방을 열 때 getChatRoom 으로 따로 가져오므로 목록에서는 제외한다.
            // (운영 uengine 테넌트에서 이 조회가 701KB / 1.0초였다)
            // PostgREST는 기본적으로 최대 1,000행만 반환한다. 서버 정렬 없이 가져온 뒤
            // 프론트에서 정렬하면 최신 방이 그 1,000행 밖에 있어 목록에서 사라질 수 있다.
            // 반드시 DB에서 마지막 메시지 시각 내림차순으로 자른 결과를 받아야 한다.
            return await storage.list(
                path,
                withTenantMatch({
                    key: 'id,name,message,participants,primary_agent_id,tenant_id',
                    orderBy: 'message->>createdAt',
                    sort: 'desc',
                    size: 1000
                })
            );
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async putObject(path: string, obj: any, options: any) {
        try {
            return await storage.putObject(path, obj, options);
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async pushObject(path: string, obj: any, options: any) {
        try {
            return await storage.pushObject(path, obj, options);
        } catch (error) {
            throw new Error(error.message);
        }
    }

    // async setObject(path: string, obj: any, options: any) {
    //     try {
    //         return await storage.setObject(`db://${path}`, obj, options);
    //     } catch (error) {
    //         throw new Error(error.message);
    //     }
    // }

    async delete(path: string, options: any) {
        try {
            return await storage.delete(path, options);
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async getDataSourceList() {
        try {
            const tenant_id = window.$tenantName;
            return await storage.list('data_source', {
                match: {
                    tenant_id: tenant_id
                }
            });
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async addDataSource(dataSource: any) {
        try {
            const tenant_id = window.$tenantName;
            dataSource.tenant_id = tenant_id;
            return await storage.putObject('data_source', dataSource);
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async updateDataSource(dataSource: any) {
        try {
            const tenant_id = window.$tenantName;
            dataSource.tenant_id = tenant_id;
            return await storage.putObject('data_source', dataSource);
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async deleteDataSource(dataSource: any) {
        try {
            return await storage.delete('data_source', { match: { uuid: dataSource.uuid } });
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async extractDatasourceSchema() {
        const datasource = await this.getDataSourceList();
        const datasourceResult = [];
        await Promise.all(
            datasource.map(async (item) => {
                const endpoint = item.value.endpoint;
                if (endpoint.includes(':54321')) {
                    const authKey = 'Authorization';
                    const authValue = 'Bearer ' + window.$supabase.supabaseKey;

                    const authHeader = item.value.headers.find((h) => h.key === authKey);
                    if (authHeader) {
                        authHeader.value = authValue;
                    } else {
                        item.value.headers.push({ key: authKey, value: authValue });
                    }
                }

                const response = await this.callDataSource(item);

                const result = [];

                for (const path in response.paths) {
                    const pathItem = response.paths[path];
                    const getMethod = pathItem.get;

                    if (getMethod && getMethod.responses?.['200']?.schema?.items?.$ref) {
                        const ref = getMethod.responses['200'].schema.items.$ref;
                        const defName = ref.replace('#/definitions/', '');
                        const definition = response.definitions[defName];

                        const columns = Object.keys(definition.properties || {});

                        result.push({
                            path,
                            description: getMethod.summary || '',
                            availableColumns: columns
                        });
                    }
                }
                datasourceResult.push({
                    endpoint: endpoint,
                    result: result
                });
            })
        );

        return datasourceResult;
    }

    async callDataSource(dataSource: any, bodyData: any = null) {
        const config = dataSource.value;

        let url = config.endpoint;

        if (config.method === 'GET' && Array.isArray(config.parameters)) {
            const params = config.parameters
                .filter((p) => p.key && p.value)
                .map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`)
                .join('&');

            if (params) {
                url += (url.includes('?') ? '&' : '?') + params;
            }
        }

        const headers: Record<string, string> = {};
        if (Array.isArray(config.headers)) {
            config.headers.forEach((h) => {
                if (h.key && h.value) {
                    headers[h.key] = h.value;
                }
            });
        }

        if (config.auth?.enabled && config.auth.username) {
            const authString = btoa(`${config.auth.username}:${config.auth.password || ''}`);
            headers['Authorization'] = `Basic ${authString}`;
        }

        const fetchOptions: RequestInit = {
            method: config.method || 'GET',
            headers
        };

        if (['POST', 'PUT', 'PATCH'].includes(config.method.toUpperCase()) && bodyData) {
            fetchOptions.body = JSON.stringify(bodyData);
            headers['Content-Type'] = 'application/json';
        }

        const response = await fetch(url, fetchOptions);
        if (!response.ok) {
            throw new Error(`HTTP ${response.status} - ${response.statusText}`);
        }
        return await response.json();
    }

    async getEnvByTenant() {
        try {
            const configmaps = await axios.get('/mcp/configmaps');
            return configmaps.data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getSecretByTenant() {
        try {
            const secret = await axios.get('/mcp/secrets');
            return secret.data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async deleteEnvByTenant(name: string) {
        try {
            const response = await axios.delete(`/mcp/configmaps?name=${name}`);
            return response.data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async deleteSecretByTenant(name: string) {
        try {
            const response = await axios.delete(`/mcp/secrets?name=${name}`);
            return response.data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async createEnvByTenant(data: any) {
        try {
            const response = await axios.post(`/mcp/configmaps`, data);
            return response.data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async createSecretByTenant(data: any) {
        try {
            const response = await axios.post(`/mcp/secrets`, data);
            return response.data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async updateEnvByTenant(data: any) {
        try {
            const response = await axios.put(`/mcp/configmaps`, data);
            return response.data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async updateSecretByTenant(data: any) {
        try {
            const response = await axios.put(`/mcp/secrets`, data);
            return response.data;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getBrowserUseSecretByTenant() {
        try {
            return await storage.getObject('env', {
                match: {
                    key: 'browser_use',
                    tenant_id: window.$tenantName
                }
            });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async createBrowserUseSecretByTenant(data: any) {
        try {
            const secretData = {
                key: 'browser_use',
                value: JSON.stringify(data),
                tenant_id: window.$tenantName
            };
            const options = {
                match: {
                    key: 'browser_use',
                    tenant_id: window.$tenantName
                }
            };
            return await storage.putObject('env', secretData, options);
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async updateBrowserUseSecretByTenant(data: any) {
        try {
            const secretData = {
                key: 'browser_use',
                value: JSON.stringify(data),
                tenant_id: window.$tenantName
            };
            return await storage.putObject('env', secretData, {
                match: {
                    key: 'browser_use',
                    tenant_id: window.$tenantName
                }
            });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async deleteBrowserUseSecretByTenant(name: string) {
        try {
            return await storage.delete('env', {
                match: {
                    key: 'browser_use',
                    tenant_id: window.$tenantName
                }
            });
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getMCPLists() {
        try {
            const response = await axios.get('/mcp/tools');
            return response.data;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    // output[formId]는 단일 실행이면 { [fieldId]: value }, 멀티 인스턴스면
    // { [executionScope]: { [fieldId]: value }, ... } 형태일 수 있어 두 모양을 모두 지원한다.
    private extractFieldFromOutput(output: any, formId: string, fieldId: string) {
        if (!output || typeof output !== 'object') return undefined;

        // 1) 정상: output[formId] 로 감싸인 형태
        //    formId 는 대소문자가 어긋나는 경우가 있어(defaultform/defaultForm) 무시하고 찾는다.
        let formOutput = output[formId];
        if (formOutput === undefined && formId) {
            const target = String(formId).toLowerCase();
            const hit = Object.keys(output).find((k) => String(k).toLowerCase() === target);
            if (hit) formOutput = output[hit];
        }

        if (formOutput && typeof formOutput === 'object') {
            if (formOutput[fieldId] !== undefined) {
                return formOutput[fieldId];
            }
            for (const scopeKey of Object.keys(formOutput)) {
                const scoped = formOutput[scopeKey];
                if (scoped && typeof scoped === 'object' && scoped[fieldId] !== undefined) {
                    return scoped[fieldId];
                }
            }
        }

        // 2) form_id 로 감싸이지 않고 필드 키가 최상위에 저장된 경우(에이전트 수행 워크아이템에서 관측).
        //    이 경우 다음 단계의 '이전 작업 입력 내역'(참조정보)이 통째로 비어 보인다.
        if (output[fieldId] !== undefined) {
            return output[fieldId];
        }

        return undefined;
    }

    /**
     * getFieldValue 가 참조하는 "같은 루트 인스턴스의 완료된 워크아이템" 목록을 가져온다.
     *
     * 폼을 열 때 FormWorkItem 이 필드마다 getFieldValue 를 병렬 호출하는데(20필드 폼이면 20회),
     * 예전에는 호출마다 getInstance 1회 + todolist 전체 컬럼 조회 1회가 그대로 반복됐다.
     * 즉 같은 응답을 20번 받아오면서 output/draft/feedback/log JSONB 를 매번 전송했다.
     *
     * 여기서는 (1) 진행 중인 동일 조회를 하나로 합치고(in-flight 공유),
     * (2) 실제로 쓰는 컬럼(output, proc_def_id, execution_scope)만 선택한다.
     * 짧은 TTL 이라 폼을 다시 열면 항상 새로 조회한다.
     */
    async _fetchDoneWorkitemsForFieldLookup(instanceId: string): Promise<any[]> {
        const now = Date.now();
        const cached = DONE_WORKITEM_LOOKUP_CACHE.get(instanceId);
        if (cached && now - cached.at < DONE_WORKITEM_LOOKUP_TTL_MS) {
            return cached.promise;
        }

        const promise = (async () => {
            const instance = await this.getInstance(instanceId);
            const rootInstanceId = (instance && instance.root_proc_inst_id) || instanceId;

            const { data, error } = await window.$supabase
                .from('todolist')
                .select('output, proc_def_id, execution_scope')
                .eq('root_proc_inst_id', rootInstanceId)
                .eq('status', 'DONE');

            if (error) {
                throw new Error('workitem not found');
            }
            return data || [];
        })();

        DONE_WORKITEM_LOOKUP_CACHE.set(instanceId, { at: now, promise });
        // 실패한 조회는 캐시에 남기지 않는다(다음 시도에서 재조회되도록).
        promise.catch(() => DONE_WORKITEM_LOOKUP_CACHE.delete(instanceId));
        return promise;
    }

    async getFieldValue(field: string, procDefId: string, instanceId: string) {
        try {
            if (!field || !procDefId || !instanceId) {
                throw new Error('field, procDefId, instanceId is required');
            }

            const fieldValue: any = {};
            const fieldInfo = field.split('.');
            const formId = fieldInfo[0];
            const fieldId = fieldInfo[1];

            // BPMN 시퀀스/서브프로세스 위치와 무관하게, 같은 루트 프로세스 인스턴스 내
            // 워크아이템의 산출물(output)에서 formId/fieldId로 직접 조회한다.
            const data = await this._fetchDoneWorkitemsForFieldLookup(instanceId);

            let candidates = (data || []).filter((item: any) => this.extractFieldFromOutput(item.output, formId, fieldId) !== undefined);

            if (candidates.length === 0) {
                fieldValue[formId] = { [fieldId]: undefined };
                return fieldValue;
            }

            // formId/fieldId만으로 둘 이상 후보가 매칭되면(예: 서로 다른 프로세스 정의가
            // 우연히 같은 formId 번호를 재사용하는 경우), formId의 실제 소유 proc_def_id로
            // 한 번 더 좁힌다.
            if (candidates.length > 1) {
                const form = await storage.getObject('form_def', {
                    match: {
                        id: formId,
                        tenant_id: window.$tenantName
                    }
                });
                const ownerProcDefId = form && (form as any).proc_def_id;
                if (ownerProcDefId) {
                    const filtered = candidates.filter((item: any) => item.proc_def_id === ownerProcDefId);
                    if (filtered.length > 0) {
                        candidates = filtered;
                    }
                }
            }

            if (candidates.length > 1) {
                const sorted = candidates.sort((a: any, b: any) => Number(a.execution_scope ?? 0) - Number(b.execution_scope ?? 0));
                const fieldList: any[] = [];
                sorted.forEach((item: any) => {
                    const value = this.extractFieldFromOutput(item.output, formId, fieldId);
                    if (value !== undefined) {
                        fieldList.push(item.execution_scope + ':' + value);
                    }
                });
                fieldValue[formId] = { [fieldId]: fieldList };
                return fieldValue;
            }

            const value = this.extractFieldFromOutput(candidates[0].output, formId, fieldId);
            fieldValue[formId] = { [fieldId]: value };
            return fieldValue;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    groupFieldsByForm(fieldValues: any) {
        const formGroups = {};

        for (const key in fieldValues) {
            if (!fieldValues[key]) {
                continue;
            }

            const form_id = key.split('.')[0];
            if (!formGroups[form_id]) {
                formGroups[form_id] = {};
            }

            const field_id = key.split('.')[1];

            if (fieldValues[key] && form_id in fieldValues[key]) {
                const actual_value = fieldValues[key][form_id][field_id];
                if (actual_value) {
                    formGroups[form_id][field_id] = actual_value;
                } else {
                    formGroups[form_id][field_id] = '';
                }
            }
        }

        return formGroups;
    }

    async getFeedback(obj: any) {
        try {
            const response = await axios.post('/completion/get-feedback', obj);
            return response.data;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async saveFeedback(feedback: string, taskId: string) {
        try {
            const workItem = await storage.getObject('todolist', {
                match: {
                    id: taskId
                }
            });
            workItem.temp_feedback = feedback;
            await storage.putObject('todolist', workItem);
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async getFeedbackDiff(taskId: string) {
        try {
            const response = await axios.post('/completion/get-feedback-diff', {
                taskId: taskId
            });
            return response.data;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    // 전체 프로세스 개선안 노드 단위 선택 반영 — process-feedback-whole-definition-review.
    // selectedIds가 changes 전체를 포함하면(전체 선택) afterXml을 그대로 새 snapshot으로 채택하고,
    // 일부만 선택되면 applySelectedChanges로 beforeXml에 선택된 변경만 병합한 XML을 snapshot으로 쓴다.
    // 어느 경우든 최종 snapshot(XML)을 convertXMLToJSON으로 재해석해 definition(JSON)을 재생성한다
    // — 두 표현이 항상 일치하도록.
    async applyFeedback(
        diff: {
            afterXml: string;
            beforeXml?: string;
            changes?: Array<{ type: 'added' | 'modified' | 'removed'; id: string }>;
            selectedIds?: string[];
        },
        taskId: string
    ) {
        try {
            if (!diff || !diff.afterXml) {
                throw new Error('afterXml not provided');
            }
            const workItem = await storage.getObject('todolist', {
                match: {
                    id: taskId
                }
            });
            if (!workItem) {
                throw new Error('workItem not found');
            }
            const defId = workItem.proc_def_id;
            const activityId = workItem.activity_id;
            const version = workItem.version;

            const process = await storage.getObject('proc_def_version', {
                match: {
                    proc_def_id: defId,
                    tenant_id: window.$tenantName,
                    version: version
                }
            });
            if (!process) {
                throw new Error('process not found');
            }

            let newSnapshot = diff.afterXml;
            if (diff.selectedIds && diff.changes && diff.changes.length > 0 && diff.beforeXml) {
                const allSelected = diff.changes.every((c) => diff.selectedIds!.includes(c.id));
                if (!allSelected) {
                    newSnapshot = applySelectedChanges(diff.beforeXml, diff.afterXml, diff.changes, diff.selectedIds);
                }
            }
            const definition = await convertXMLToJSONShared(newSnapshot, defId);
            // XML 에 실리지 않은 분기 조건(게이트웨이 판단 근거 · 연결선 조건)은 이전 버전 정의에서 채운다 — 편집기 저장과 같은 규칙.
            preserveBranchConditions(definition, process.definition);

            let parentVersion: string = process.version || version;
            if (parentVersion.includes('-')) {
                parentVersion = parentVersion.split('-')[0];
            }
            const newVersion = parentVersion + '-' + Math.random().toString(36).substring(2, 15);
            const newProcess = {
                proc_def_id: defId,
                version: newVersion,
                version_tag: 'minor',
                snapshot: newSnapshot,
                definition: definition,
                arcv_id: defId + '_' + newVersion,
                parent_version: parentVersion,
                source_todolist_id: workItem.id
            };
            await storage.putObject('proc_def_version', newProcess);

            // 병합 요청 생성 — 기준은 이 초안이 갈라져 나온 parentVersion 이다.
            const user = await this.getUserInfo();
            const feedbackActivity = definition.activities?.find((a: any) => a.id === activityId);
            const feedbackOrigin = feedbackActivity?.name || activityId;
            const changeSummary = describeBpmnChanges(process.snapshot || '', newSnapshot);
            await this.createResourcePrRecord('bpmn', {
                resourceId: defId,
                branchName: `v${newVersion}`,
                baseBranch: `v${parentVersion}`,
                // 제목이 곧 검토자가 읽는 한 줄이다. "…에서 시작된 프로세스 개선" 은 어디서
                // 출발했는지만 말할 뿐 무엇이 바뀌는지는 말해 주지 않아, 병합 요청함에서
                // 같은 프로세스의 요청 여러 건이 제목만으로는 갈리지 않는다.
                title: changeSummary
                    ? `[피드백] ${feedbackOrigin}: ${changeSummary}`
                    : `[피드백] ${feedbackOrigin}에서 시작된 프로세스 개선`,
                description: changeSummary || '피드백 기반 자동 생성',
                requesterId: user.uid,
                requesterName: user.name || localStorage.getItem('userName') || ''
            });

            // 임시 minor 버전으로 해당 워크아이템만 재실행
            // workItem.version = newVersion;
            // workItem.version_tag = 'minor';
            // workItem.status = 'SUBMITTED';
            // await storage.putObject('todolist', workItem);
        } catch (error) {
            throw new Error(error.message);
        }
    }

    /**
     * 지금 이 브라우저가 어느 화면을 보고 있는지 남긴다.
     *
     * 두 가지에 쓰인다.
     *   1. 보고 있는 채팅방의 알림은 만들지 않는다(handle_chat_insert 트리거).
     *   2. `last_active_at` 으로 "지금 쓰고 있는 기기" 를 가린다. 알림을 어느
     *      기기로 보낼지가 이 값으로 정해진다 — PC 앞에 앉아 있는데 이것이
     *      낡아 있으면 알림이 휴대폰으로만 간다.
     *
     * **이 기기 줄만** 고친다. 이메일로만 찾으면 휴대폰 줄까지 함께 덮어써
     * 휴대폰 알림이 조용히 끊긴다.
     */
    async saveAccessPage(user_email: string, access_page: string) {
        try {
            const now = new Date().toISOString();
            await storage.putObject(
                'user_devices',
                {
                    user_email,
                    device_id: deviceId(window),
                    device_type: deviceType(window),
                    access_page,
                    last_access_at: now,
                    last_active_at: now
                },
                { onConflict: 'user_email,device_id' }
            );
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async getInstanceSource(proc_inst_id: string) {
        try {
            const response = await storage.list('proc_inst_source', {
                match: {
                    proc_inst_id: proc_inst_id
                },
                sort: 'desc',
                orderBy: 'created_at'
            });
            return response;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async putInstanceSource(source: any) {
        try {
            return await storage.putObject('proc_inst_source', source);
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async deleteInstanceSource(source: any) {
        try {
            return await storage.delete('proc_inst_source', { match: { id: source.id } });
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async getUserById(id: string) {
        try {
            const user = await storage.getObject('users', {
                match: {
                    id: id,
                    tenant_id: window.$tenantName
                }
            });
            if (!user) {
                throw new Error('user not found');
            }
            return user;
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async getVecsDocuments(options?: any) {
        try {
            if (!options.agent_id) {
                throw new Error('agent_id is required');
            }
            const response = await storage.callProcedure('get_memories', {
                agent: options.agent_id,
                lim: options.limit || 100
            });
            if (response) {
                return response;
            }
            return [];
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async deleteVecsDocument(options?: any) {
        try {
            if (options.agent_id) {
                return await storage.callProcedure('delete_memories_by_agent', {
                    agent: options.agent_id
                });
            } else if (options.memory_id) {
                return await storage.callProcedure('delete_memory', {
                    mem_id: options.memory_id
                });
            }
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async getReworkActivities(workItem: any) {
        try {
            const response = await axios.post('/completion/get-rework-activities', workItem);
            if (response.status === 200) {
                return response.data;
            } else {
                throw new Error(response.data.message);
            }
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async reWorkItem(item?: any) {
        try {
            if (!item.instanceId || !item.activities) {
                throw new Error('instance Id and activities are required');
            }
            const response = await axios.post('/completion/rework-complete', item);
            if (response.status === 200) {
                return response.data;
            } else {
                throw new Error(response.data.message);
            }
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async enableRework(workItem?: any) {
        try {
            if (!workItem) {
                return false;
            }
            if (workItem.worklist) {
                const { worklist, activity, ...rest } = workItem;
                workItem = {
                    ...worklist,
                    ...activity,
                    ...rest
                };
            }

            const isCompleted = workItem.status === 'COMPLETED' || workItem.status === 'DONE';
            if (!isCompleted) {
                return false;
            }

            const activityId = workItem.tracingTag;
            const procInstId = workItem.instId;

            const allWorkItems = await storage.list('todolist', {
                match: {
                    proc_inst_id: procInstId,
                    activity_id: activityId,
                    tenant_id: window.$tenantName
                },
                orderBy: 'rework_count',
                sort: 'desc'
            });

            if (allWorkItems.length === 0) {
                return false;
            }

            const recentWorkItem = allWorkItems[0];
            const isRecentWorkItem = recentWorkItem.id === workItem.taskId;

            if (isRecentWorkItem) {
                return true;
            }

            const isAllCompleted = allWorkItems.every((item) => item.status === 'COMPLETED' || item.status === 'DONE');

            return isAllCompleted;
        } catch (error) {
            console.error('Error checking rework enable:', error);
            return false;
        }
    }

    async watchData(table: string, channel: string, callback: (payload: any) => void, options?: any) {
        try {
            const subscription = await storage.watch(table, channel, callback, options);
            return subscription;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    async getTenantInfo(id: string) {
        try {
            const response = await storage.getObject('tenants', {
                match: {
                    id: id
                }
            });
            if (response) {
                return response;
            }
            return null;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    // skills
    async saveSkills(skills: any, isOverride?: boolean) {
        try {
            const tenantId = window.$tenantName;
            const tenantInfo = await this.getTenantInfo(tenantId);
            if (!tenantInfo) {
                throw new Error('tenant not found');
            }
            let tenantSkills = tenantInfo.skills || [];
            if (isOverride) {
                tenantSkills = skills;
            } else {
                // 기존 skills와 새로운 skills를 병합하고 중복 제거
                const mergedSkills = [...new Set([...tenantSkills, ...skills])];
                tenantSkills = mergedSkills;
            }
            await storage.putObject('tenants', {
                id: tenantId,
                skills: tenantSkills
            });

            return tenantSkills;
        } catch (error) {
            throw new Error(error.message);
        }
    }

    /**
     * deepagent(bpmn-process-generation-skill)가 서비스 실행 모드에서 생성해 돌려준
     * 프로세스 정의 결과를 기존 저장 API로 영속화한다.
     * pdf2bpmn 백엔드의 후처리(_save_proc_def / _save_form_def / 스킬 동기화)와
     * 동일한 결과를 프론트에서 수행한다.
     *
     * 입력 result (references/09-service-execution.md 출력 계약):
     * {
     *   type: 'process-definition-result',
     *   processDefinition: { processDefinitionId, processDefinitionName, definition contract..., dmn_decisions, dmn_rules },
     *   forms?: [{ activity_id, form_id, html }],
     *   skills?: string[],
     *   bpmn?: string | null
     * }
     * options: { version?, version_tag?, owner? }
     */
    async saveGeneratedProcessArtifacts(result: any, options: any = {}) {
        if (!result) throw new Error('saveGeneratedProcessArtifacts: result is empty');

        // deepagent done.content가 문자열(JSON)로 오는 경우 파싱
        let payload: any = result;
        if (typeof payload === 'string') {
            try {
                payload = JSON.parse(payload);
            } catch (e) {
                throw new Error('saveGeneratedProcessArtifacts: result JSON 파싱 실패');
            }
        }

        // 최상위 래퍼 허용: { processDefinition: {...} } 또는 정의 객체 자체
        const def = payload.processDefinition || payload.process_definition || payload.definition || payload;
        const procDefId = def.processDefinitionId || def.processDefinitionID || def.id;
        const procName = def.processDefinitionName || def.name;
        if (!procDefId) {
            throw new Error('saveGeneratedProcessArtifacts: processDefinitionId 누락');
        }

        const saved: any = { procDefId, name: procName, forms: [], agents: [], skills: [], dmnRules: 0 };

        // 1) proc_def 저장 (definition JSON + bpmn). pdf2bpmn처럼 bpmn은 선택(없으면 null).
        await this.putRawDefinition(payload.bpmn ?? null, procDefId, {
            name: procName,
            type: 'bpmn',
            owner: options.owner || null,
            definition: def,
            version: options.version,
            version_tag: options.version_tag
        });

        // 2) 폼 저장 (form_def). 각 폼 HTML을 활동에 연결.
        const forms = Array.isArray(payload.forms) ? payload.forms : [];
        for (const f of forms) {
            const activityId = f.activity_id || f.activityId;
            const html = f.html || f.content;
            if (!activityId || !html) continue;
            const formId = f.form_id || f.formId || `${procDefId}_${String(activityId).toLowerCase()}_form`;
            try {
                await this.putRawDefinition(html, formId, {
                    type: 'form',
                    proc_def_id: procDefId,
                    activity_id: activityId
                });
                saved.forms.push(formId);
            } catch (e) {
                console.warn('[saveGeneratedProcessArtifacts] form 저장 실패:', formId, e);
            }
        }

        // 3) DMN 규칙 저장 (business rule raw). processDefinition.dmn_rules 또는 result.dmn 사용.
        const dmnRules: any[] = def.dmn_rules || payload.dmn?.dmn_rules || payload.dmn_rules || [];
        for (const rule of dmnRules) {
            const ruleId = rule.rule_id || rule.id;
            if (!ruleId) continue;
            try {
                await this.putRawDefinition(rule, ruleId, { type: 'rule' });
                saved.dmnRules++;
            } catch (e) {
                console.warn('[saveGeneratedProcessArtifacts] dmn rule 저장 실패:', ruleId, e);
            }
        }

        // 4) 에이전트 생성/매핑 (pdf2bpmn _insert_agent_user + _sync_skills_to_supabase 동일).
        //    - users(is_agent=true) 행 생성. 중복은 username/role 기준으로 기존 agent 재사용.
        //    - putAgent가 내부적으로 replaceAgentSkills로 agent_skills + users.skills 동기화.
        const agents: any[] = Array.isArray(payload.agents) ? payload.agents : Array.isArray(def.agents) ? def.agents : [];
        if (agents.length > 0) {
            let existingAgents: any[] = [];
            try {
                existingAgents =
                    (await storage.list('users', {
                        match: { is_agent: true, tenant_id: window.$tenantName }
                    })) || [];
            } catch (e) {
                /* best-effort: 기존 agent 조회 실패 시 신규 생성 */
            }
            const norm = (s: any) =>
                String(s || '')
                    .trim()
                    .toLowerCase()
                    .replace(/\s+/g, '');
            for (const a of agents) {
                try {
                    const name = a.name || a.username;
                    const role = a.role || '';
                    // 중복 방지: username/role이 같은 기존 agent 재사용 (pdf2bpmn 동일)
                    const dup = existingAgents.find(
                        (u: any) => (name && norm(u.username) === norm(name)) || (role && norm(u.role) === norm(role))
                    );
                    const agentId =
                        dup?.id ||
                        a.id ||
                        a.endpoint ||
                        (typeof crypto !== 'undefined' && (crypto as any).randomUUID
                            ? (crypto as any).randomUUID()
                            : `agent_${Date.now()}_${saved.agents.length}`);
                    const skills = Array.isArray(a.skills)
                        ? a.skills
                        : typeof a.skills === 'string'
                            ? a.skills
                                .split(',')
                                .map((s: string) => s.trim())
                                .filter(Boolean)
                            : [];
                    await this.putAgent({
                        id: agentId,
                        name,
                        role,
                        goal: a.goal || '',
                        persona: a.persona || '',
                        tools: a.tools || '',
                        endpoint: a.endpoint || null,
                        description: a.description || null,
                        skills,
                        model: a.model || null,
                        isAgent: true,
                        type: 'agent',
                        alias: a.alias || null
                    });
                    saved.agents.push(agentId);
                } catch (e) {
                    console.warn('[saveGeneratedProcessArtifacts] agent 저장 실패:', a?.name, e);
                }
            }
        }

        // 5) 재사용 스킬명 등록 (tenants.skills). 에이전트별 매핑은 위 putAgent에서 이미 수행됨.
        const skillNames: string[] = Array.isArray(payload.skills) ? payload.skills : Array.isArray(def.skills) ? def.skills : [];
        if (skillNames.length > 0) {
            try {
                await this.saveSkills(skillNames);
                saved.skills = skillNames;
            } catch (e) {
                console.warn('[saveGeneratedProcessArtifacts] skills 등록 실패:', e);
            }
        }

        return saved;
    }

    async uploadSkills(options: any) {
        try {
            let response: any = null;
            const header = {
                Accept: 'application/json'
            };
            if (options.type == 'file') {
                const form = new FormData();
                form.append('file', options.file, options.file.name);
                form.append('tenant_id', window.$tenantName);
                // overwrite: 이미 등록된 스킬이면 내용을 교체한다(사용자가 저장 버튼을 눌러 수정을
                // 반영하는 경우). 없으면 서버가 409 로 거부해 수정이 조용히 유실된다.
                if (options.overwrite) form.append('overwrite', 'true');

                response = await deepagentsApi.post('/process-gpt-deepagents/skills/upload', form, {
                    headers: header
                });
            } else if (options.type == 'url') {
                response = await deepagentsApi.post(
                    '/process-gpt-deepagents/skills/upload-from-git',
                    {
                        repo_url: options.url,
                        tenant_id: window.$tenantName,
                        owner_id: localStorage.getItem('uid')
                    },
                    {
                        headers: header
                    }
                );
            }

            if (response.status === 201) {
                const skillName = response.data.skill_name;
                // skipRegister(draft): 파일만 업로드(편집기 로드용)하고 tenants.skills 목록 등록은 건너뛴다.
                // 최종 저장 시 호출부가 saveSkills 로 승격(목록 노출)한다.
                if (skillName && !options.skipRegister) {
                    await this.saveSkills([skillName]);
                }
                return response.data;
            } else {
                throw new Error(response);
            }
        } catch (error) {
            throw new Error(error.detail);
        }
    }

    async checkSkills(options: any) {
        try {
            const encodedSkills = encodeURIComponent(options.skillName);
            const tenantId = window.$tenantName;
            let query = `name=${encodedSkills}`;
            if (tenantId) {
                query += `&tenant_id=${tenantId}`;
            }
            const response = await axios.get(`/claude-skills/skills/check?${query}`);
            if (response.status === 200) {
                return response.data;
            } else {
                return false;
            }
        } catch (error) {
            console.log(error);
            return false;
        }
    }

    async deleteSkills(options: any) {
        try {
            const skillName = options.skillName;
            const response = await deepagentsApi.delete(`/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}`, {
                data: { tenant_id: window.$tenantName, mode: 'local' }
            });
            if (response.status === 200 && response.data && response.data.skill_name) {
                const deletedSkill = response.data.skill_name;
                const tenantId = window.$tenantName;
                const tenantInfo = await this.getTenantInfo(tenantId);
                if (!tenantInfo) {
                    throw new Error('tenant not found');
                }
                let tenantSkills = tenantInfo.skills || [];
                tenantSkills = tenantSkills.filter((skill: any) => skill.name !== deletedSkill);
                await this.saveSkills(tenantSkills);
                // 사이드바 SkillList 가 즉시 반영되도록 알림 (tenant_skills realtime 이 지연/비활성인 경우 대비).
                EventBus.emit('skillsRemoved', [deletedSkill]);
                return response.data;
            } else {
                return false;
            }
        } catch (error) {
            throw new Error(error.detail);
        }
    }

    async getTenantSkills(tenantId: string) {
        try {
            const response = await deepagentsApi.get(`/process-gpt-deepagents/skills?tenant_id=${encodeURIComponent(tenantId)}`);
            if (response.status === 200) {
                return response.data;
            } else {
                return [];
            }
        } catch (error) {
            console.error('테넌트 스킬 목록 조회 실패:', error);
            return [];
        }
    }

    async getTenantBuiltinSkills() {
        try {
            const response = await deepagentsApi.get('/process-gpt-deepagents/skills-builtin');
            if (response.status === 200) {
                return response.data;
            } else {
                return [];
            }
        } catch (error) {
            console.error('기본 내장 스킬 목록 조회 실패:', error);
            return [];
        }
    }

    // ============================================================
    // 스킬 피드백 제안 (DB: feedback_proposals)
    // 워크아이템 피드백을 바탕으로 생성된 스킬 개선 제안을 조회/결정한다.
    // ============================================================

    async getPendingSkillProposalBatches(tenantId: string) {
        try {
            const response = await axios.get('/feedback-proposals', {
                params: { tenant_id: tenantId }
            });
            const proposals = Array.isArray(response.data?.proposals) ? response.data.proposals : [];
            // list_feedback_proposals only ever returns PROPOSED batches, but doesn't echo a
            // status field back — buildSkillProposalMap (useSkillProposals.js) requires one.
            return proposals.map((p: any) => ({ ...p, status: 'PROPOSED' }));
        } catch (error) {
            console.error('스킬 제안 배치 조회 실패:', error);
            return [];
        }
    }

    /**
     * 워크아이템마다, 거기 남겨진 피드백(작성자 포함)이 어떤 처리 회차로 묶여 어느 단계인지
     * (수집 중·폐기·승인 대기·반영됨…)와 무엇으로 분류돼 어떤 병합 요청이 됐는지를 받는다.
     * 처리 단위는 워크아이템이다 — 워크아이템 하나에 회차가 여럿일 수 있다.
     */
    async getMyFeedback(tenantId: string, userId: string, scope: 'participating' | 'mine' = 'participating') {
        // participating: 내가 참여 중인 인스턴스·담당 워크아이템까지 — 누가 남긴 피드백이든 함께 본다.
        // mine: 내가 피드백을 남긴 워크아이템만.
        const response = await axios.get('/feedback-proposals/my-feedback', {
            params: { tenant_id: tenantId, user_id: userId, scope }
        });
        return Array.isArray(response.data?.workitems) ? response.data.workitems : [];
    }

    async watchFeedbackProposals(callback: (payload: any) => void, options: any = {}) {
        try {
            const channel = options?.channel || `feedback-proposals-${Date.now()}-${Math.random().toString(16).slice(2)}`;
            return await storage._watch(
                {
                    channel,
                    table: 'feedback_proposals',
                    filter: options?.filter || null
                },
                (payload) => {
                    callback(payload);
                }
            );
        } catch (error) {
            //@ts-ignore
            throw new Error(error.message);
        }
    }

    async decideFeedbackProposalTarget(params: {
        batchId: string;
        targetType: string;
        status: string;
        decidedBy: string;
        decidedByName?: string;
        decidedByEmail?: string;
        decisionNote?: string;
        // 누른 target 의 배열 위치. 같은 종류의 target 이 여럿이어도 그 target 만 결정된다.
        targetIndex?: number;
    }) {
        try {
            // APPROVED SKILL targets trigger apply_approved_proposal (deep agent run) as a
            // background task on the agent-feedback service — a direct DB write here would
            // mark the decision but silently skip that application step.
            const action = params.status === 'APPROVED' ? 'approve' : 'reject';
            // 승인된 스킬 target 은 agent-feedback 이 승인자 권한으로 스킬 API 에 커밋한다 —
            // 스킬 API 는 요청자 JWT 로 테넌트를 검증하므로 토큰이 없으면 병합 요청이 열리지 않는다.
            const token = await getAgentApiToken();
            const response = await axios.post(
                `/feedback-proposals/${encodeURIComponent(params.batchId)}/targets/${encodeURIComponent(params.targetType)}/${action}`,
                {
                    approver_id: params.decidedBy,
                    approver_name: params.decidedByName || null,
                    approver_email: params.decidedByEmail || null,
                    decision_note: params.decisionNote || null,
                    target_index: Number.isInteger(params.targetIndex) ? params.targetIndex : null
                },
                token ? { headers: { Authorization: `Bearer ${token}` } } : undefined
            );
            return response.data;
        } catch (error) {
            console.error('스킬 제안 결정 처리 실패:', error);
            throw error;
        }
    }

    async getSkillFile(skillName: string, fileName?: string) {
        try {
            let url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/files`;
            const tenantId = window.$tenantName;
            if (fileName) {
                url += `/${encodeURIComponent(fileName)}`;
            }
            if (tenantId) {
                url += `?tenant_id=${encodeURIComponent(tenantId)}`;
            }
            const response = await deepagentsApi.get(url);
            if (response.status === 200) {
                return response.data;
            } else {
                return false;
            }
        } catch (error) {
            return false;
        }
    }

    /**
     * 스킬 전용 도구 화면용 — 딥 에이전트의 도구 카탈로그·도구별 스킬 연결 현황·스킬 전용 지정.
     * 카탈로그는 MCP 서버를 띄워 목록을 받으므로 첫 조회가 느릴 수 있다(서버가 캐시한다).
     */
    async getSkillToolCatalog() {
        const resp = await deepagentsApi.get('/process-gpt-deepagents/skill-tools/catalog', {
            params: { tenant_id: window.$tenantName },
            timeout: 60000
        });
        return resp.data;
    }

    async getSkillToolBindings() {
        const resp = await deepagentsApi.get('/process-gpt-deepagents/skill-tools/bindings', {
            params: { tenant_id: window.$tenantName },
            timeout: 60000
        });
        return resp.data;
    }

    /** 테넌트 관리자가 스킬 전용으로 지정한 도구 이름. */
    async getSkillOnlyTools() {
        const resp = await deepagentsApi.get('/process-gpt-deepagents/skill-tools/skill-only', {
            params: { tenant_id: window.$tenantName }
        });
        return resp.data;
    }

    /**
     * 바꾼 도구만 보내 스킬 전용 지정을 고친다. 다른 화면·관리자가 바꾼 지정을 덮어쓰지 않는다.
     * 관리자가 아니면 서버가 403 으로 거부한다. 결과로 저장된 전체 목록을 돌려준다.
     */
    async patchSkillOnlyTools(change: { add?: string[]; remove?: string[] }) {
        const resp = await deepagentsApi.patch(
            '/process-gpt-deepagents/skill-tools/skill-only',
            { tenant_id: window.$tenantName, ...change },
            { headers: { 'Content-Type': 'application/json' } }
        );
        return resp.data;
    }

    /** 스킬 전용 도구 목록을 통째로 저장한다. 관리자가 아니면 서버가 403 으로 거부한다. */
    async putSkillOnlyTools(tools: string[]) {
        const resp = await deepagentsApi.put(
            '/process-gpt-deepagents/skill-tools/skill-only',
            { tenant_id: window.$tenantName, tools },
            { headers: { 'Content-Type': 'application/json' } }
        );
        return resp.data;
    }

    /**
     * Git 없이 스킬 파일 하나를 테넌트 스킬 디렉터리에 직접 저장한다.
     * Git 공급자가 연결되지 않은 테넌트는 커밋 경로(putSkillFile)를 쓸 수 없으므로 이 경로를 쓴다.
     * 버전·병합 관리는 제공되지 않는다(git 연결 시에만 가능).
     */
    async putSkillFileLocal(skillName: string, filePath: string, content: string) {
        const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/files/${filePath
            .split('/')
            .map((seg) => encodeURIComponent(seg))
            .join('/')}`;
        const response = await deepagentsApi.put(
            url,
            { tenant_id: window.$tenantName, content },
            { headers: { 'Content-Type': 'application/json' } }
        );
        if (response.status === 200 || response.status === 201) return response.data;
        throw new Error(response.data?.error || 'Failed to save skill file');
    }

    async putSkillFile(
        skillName: string,
        filePath: string,
        content: string,
        commitMessage = 'docs: update skill description',
        branch = 'main'
    ) {
        try {
            const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/commit`;
            const tenantId = window.$tenantName;
            const body: any = {
                tenant_id: tenantId,
                file_path: filePath,
                content: content,
                message: commitMessage,
                branch: branch
            };
            if (localStorage.getItem('userName') && localStorage.getItem('email')) {
                body.author_name = localStorage.getItem('userName');
                body.author_email = localStorage.getItem('email');
            }

            const response = await deepagentsApi.post(url, body, {
                headers: {
                    'Content-Type': 'application/json'
                }
            });
            if (response.status === 200 || response.status === 201) {
                return response.data;
            } else {
                throw new Error(response.data.message);
            }
        } catch (error) {
            throw new Error(error.detail);
        }
    }

    async addCommitToSkillPrBranch(
        skillName: string,
        branchName: string,
        filePath: string,
        content: string,
        commitMessage: string
    ): Promise<any> {
        return this.putSkillFile(skillName, filePath, content, commitMessage, branchName);
    }

    /**
     * 스킬 레포의 브랜치 목록. 조회 자체가 실패하면 `error` 에 사유를 담아 돌려준다 —
     * 실패를 빈 목록으로만 알리면 호출부가 "레포가 없다"로 오해해, 이미 있는 레포를
     * 다시 만들라고 권하거나 병합 요청 목록을 통째로 감추게 된다.
     */
    async getSkillBranches(
        skillName: string
    ): Promise<{ branches: { name: string; sha: string }[]; default_branch: string; error?: string }> {
        try {
            const params = new URLSearchParams();
            if (window.$tenantName) params.set('tenant_id', window.$tenantName);
            const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/branches?${params}`;
            const response = await deepagentsApi.get(url);
            if (response.status === 200) {
                return {
                    branches: response.data.branches ?? [],
                    default_branch: response.data.default_branch || 'main'
                };
            }
            return { branches: [], default_branch: 'main', error: `HTTP ${response.status}` };
        } catch (error: any) {
            console.error('스킬 브랜치 목록 조회 실패:', error);
            return { branches: [], default_branch: 'main', error: describeApiError(error) };
        }
    }

    async getSkillCommits(skillName: string, branch?: string): Promise<any[]> {
        try {
            const params = new URLSearchParams();
            if (window.$tenantName) params.set('tenant_id', window.$tenantName);
            if (branch) params.set('branch', branch);
            const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/commits?${params}`;
            const response = await deepagentsApi.get(url);
            if (response.status === 200) {
                return response.data.commits ?? [];
            }
            return [];
        } catch (error) {
            console.error('스킬 커밋 이력 조회 실패:', error);
            return [];
        }
    }

    /**
     * 병합 요청의 병합 전 검증 상태를 가져온다.
     *
     * "이 병합 요청을 병합하면 기존 동작이 깨지는가" 를 base(변경 전)/head(변경 후)
     * 비교로 답한다. 아직 실행 전이면 run 이 null 이고, 검증에 쓰일 시나리오(cases)만 온다.
     */
    async getPrVerification(skillName: string, prNumber: number): Promise<any> {
        try {
            const params = new URLSearchParams();
            if (window.$tenantName) params.set('tenant_id', window.$tenantName);
            const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/pull-requests/${prNumber}/verification?${params}`;
            const response = await deepagentsApi.get(url);
            if (response.status === 200) return response.data;
            return null;
        } catch (error: any) {
            console.error('병합 전 검증 조회 실패:', error);
            return null;
        }
    }

    /**
     * 병합 전 검증을 실행한다(백그라운드). 이미 돌고 있으면 그 회차를 그대로 돌려준다.
     *
     * 검증할 시나리오가 없는 스킬이면 409 와 함께 사유가 오므로, 화면이 그대로 보여준다.
     */
    async startPrVerification(skillName: string, prNumber: number): Promise<any> {
        const params = new URLSearchParams();
        if (window.$tenantName) params.set('tenant_id', window.$tenantName);
        const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/pull-requests/${prNumber}/verification?${params}`;
        try {
            const response = await deepagentsApi.post(url, {});
            return response.data;
        } catch (error: any) {
            // 인터셉터가 상태코드를 버리고 본문만 reject 한다 — 사유를 그대로 화면에 올린다.
            if (error && typeof error === 'object' && 'error' in error) return error;
            throw error;
        }
    }

    /**
     * 회귀 테스트 시나리오를 만들어 붙인다(백그라운드). options.replace 면 기존 것을 대체한다.
     *
     * 기준은 PR 의 base(변경 전) 버전이다. 진행 상태는 별도 엔드포인트가 아니라
     * 기존 검증 조회(getPrVerification)의 `backfill` 필드로 따라간다.
     */
    async startEvalBackfill(skillName: string, prNumber: number, options?: { replace?: boolean }): Promise<any> {
        const params = new URLSearchParams();
        if (window.$tenantName) params.set('tenant_id', window.$tenantName);
        const url = `/process-gpt-deepagents/skills/${encodeURIComponent(
            skillName
        )}/pull-requests/${prNumber}/verification/scenarios?${params}`;
        try {
            // replace=true 는 이미 있는 시나리오를 버리고 다시 뽑으라는 뜻이다. 교체는 새
            // 시나리오가 확정된 뒤에 일어나므로, 실패하면 기존 시나리오가 그대로 남는다.
            const response = await deepagentsApi.post(url, { replace: !!options?.replace });
            return response.data;
        } catch (error: any) {
            // 인터셉터가 상태코드를 버리고 본문만 reject 한다 — 사유를 그대로 화면에 올린다.
            if (error && typeof error === 'object' && 'error' in error) return error;
            throw error;
        }
    }

    /**
     * 생성 시 실엔진 검증이 통과시킨 분기 케이스를 프로세스의 회귀 스위트로 승격한다.
     *
     * 시나리오를 새로 만드는 것이 아니라 이미 만들어져 통과한 것을 옮기는 일이라 모델 호출이
     * 없다. draft 가 아니라 **정식 프로세스로 저장되는 시점**에 부른다 — 채팅에서 버린
     * draft 의 케이스가 스위트에 남지 않게 하기 위해서다.
     */
    async promoteProcessScenarios(procDefId: string, passingCases: any[], options?: { replace?: boolean }) {
        if (!procDefId || !Array.isArray(passingCases) || passingCases.length === 0) return null;
        const params = new URLSearchParams();
        if (window.$tenantName) params.set('tenant_id', window.$tenantName);
        const url = `/process-gpt-deepagents/resources/bpmn/${encodeURIComponent(procDefId)}/verification/scenarios?${params}`;
        try {
            const response = await deepagentsApi.post(url, {
                passing_cases: passingCases,
                replace: !!options?.replace
            });
            return response.data;
        } catch (error: any) {
            // 인터셉터가 상태코드를 버리고 본문만 reject 한다 — 사유를 그대로 올린다.
            if (error && typeof error === 'object' && 'error' in error) return error;
            throw error;
        }
    }

    /**
     * 프로세스의 회귀 시나리오를 변경 전(base) 정의에서 직접 만든다.
     *
     * 승격(promoteProcessScenarios)은 생성 시 실엔진 검증이 통과시킨 케이스를 옮기는 것이라,
     * 그 게이트를 거치지 않은 프로세스에는 옮길 케이스가 없다. 이 경로는 정의의 배타
     * 게이트웨이 조합을 훑어 경로를 계산한다 — 병합 전 검증도 같은 재생 방식이라 모델도
     * 실행 엔진도 부르지 않는다(의사결정의 buildDmnScenarios 와 같은 자리).
     */
    async buildProcessScenarios(procDefId: string, options?: { baseRef?: string; replace?: boolean }) {
        if (!procDefId) return null;
        const params = new URLSearchParams();
        if (window.$tenantName) params.set('tenant_id', window.$tenantName);
        const url = `/process-gpt-deepagents/resources/bpmn/${encodeURIComponent(procDefId)}/verification/scenarios?${params}`;
        try {
            const response = await deepagentsApi.post(url, {
                base_ref: options?.baseRef || '',
                replace: !!options?.replace
            });
            return response.data;
        } catch (error: any) {
            // 인터셉터가 상태코드를 버리고 본문만 reject 한다 — 사유를 그대로 화면에 올린다.
            if (error && typeof error === 'object' && 'error' in error) return error;
            throw error;
        }
    }

    /**
     * 리소스 타입을 가리지 않는 병합 전 검증 조회.
     *
     * 스킬 경로는 깃 PR 번호로 찾지만 프로세스·DMN 병합 요청에는 깃 PR 이 없다 —
     * `resource_pull_requests.id` 로 찾는다.
     */
    async getResourceVerification(resourceType: string, resourceId: string, prId: string): Promise<any> {
        try {
            const params = new URLSearchParams();
            if (window.$tenantName) params.set('tenant_id', window.$tenantName);
            const url = `/process-gpt-deepagents/resources/${encodeURIComponent(resourceType)}/${encodeURIComponent(
                resourceId
            )}/pull-requests/${encodeURIComponent(prId)}/verification?${params}`;
            const response = await deepagentsApi.get(url);
            if (response.status === 200) return response.data;
            return null;
        } catch (error: any) {
            console.error('병합 전 검증 조회 실패:', error);
            return null;
        }
    }

    /** 리소스 타입을 가리지 않는 병합 전 검증 시작(백그라운드). */
    async startResourceVerification(resourceType: string, resourceId: string, prId: string): Promise<any> {
        const params = new URLSearchParams();
        if (window.$tenantName) params.set('tenant_id', window.$tenantName);
        const url = `/process-gpt-deepagents/resources/${encodeURIComponent(resourceType)}/${encodeURIComponent(
            resourceId
        )}/pull-requests/${encodeURIComponent(prId)}/verification?${params}`;
        try {
            const response = await deepagentsApi.post(url, {});
            return response.data;
        } catch (error: any) {
            // 인터셉터가 상태코드를 버리고 본문만 reject 한다 — 사유를 그대로 화면에 올린다.
            if (error && typeof error === 'object' && 'error' in error) return error;
            throw error;
        }
    }

    /**
     * 의사결정(DMN)의 회귀 시나리오를 규칙 표에서 만든다.
     *
     * 표에서 파생하므로 모델을 부르지 않는다 — 규칙 행마다 그 행을 맞히는 입력, 숫자
     * 조건의 경계값, 어디에도 맞지 않는 입력을 코드로 만든다. 기준은 변경 전 버전이다.
     */
    async buildDmnScenarios(dmnId: string, options?: { baseRef?: string; replace?: boolean }) {
        if (!dmnId) return null;
        const params = new URLSearchParams();
        if (window.$tenantName) params.set('tenant_id', window.$tenantName);
        const url = `/process-gpt-deepagents/resources/dmn/${encodeURIComponent(dmnId)}/verification/scenarios?${params}`;
        try {
            const response = await deepagentsApi.post(url, {
                base_ref: options?.baseRef || '',
                replace: !!options?.replace
            });
            return response.data;
        } catch (error: any) {
            // 인터셉터가 상태코드를 버리고 본문만 reject 한다 — 사유를 그대로 화면에 올린다.
            if (error && typeof error === 'object' && 'error' in error) return error;
            throw error;
        }
    }

    /** 이 프로세스에 병합 전 비교에 쓸 회귀 시나리오가 있는지 조회한다. */
    async getProcessScenarios(procDefId: string) {
        if (!procDefId) return { suite_id: '', case_count: 0, cases: [] };
        const params = new URLSearchParams();
        if (window.$tenantName) params.set('tenant_id', window.$tenantName);
        const url = `/process-gpt-deepagents/resources/bpmn/${encodeURIComponent(procDefId)}/verification/scenarios?${params}`;
        const response = await deepagentsApi.get(url);
        return response.data;
    }

    async createSkillRepo(skillName: string, options?: { initialContent?: string; filePath?: string }) {
        const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/repo`;
        const body: Record<string, string> = { tenant_id: window.$tenantName };
        const uid = localStorage.getItem('uid');
        if (uid) body.owner_id = uid;
        if (options?.initialContent !== undefined) body.initial_content = options.initialContent;
        if (options?.filePath !== undefined) body.file_path = options.filePath;
        const response = await deepagentsApi.post(url, body);
        if (response.status === 200 || response.status === 201) {
            return response.data;
        }
        throw new Error(response.data?.message || 'Repo creation failed');
    }

    async createSkillBranch(skillName: string, branch: string, from = 'main') {
        const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/branches`;
        const response = await deepagentsApi.post(url, {
            tenant_id: window.$tenantName,
            branch,
            from
        });
        if (response.status === 200 || response.status === 201) {
            return response.data;
        }
        throw new Error(response.data?.message || 'Branch creation failed');
    }

    async createSkillPullRequest(skillName: string, title: string, description: string, head: string, base = 'main') {
        const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/pull-requests`;
        const response = await deepagentsApi.post(url, {
            tenant_id: window.$tenantName,
            title,
            description,
            head,
            base
        });
        if (response.status === 200 || response.status === 201) {
            return response.data;
        }
        throw new Error(response.data?.message || 'PR creation failed');
    }

    async getSkillPullRequests(skillName: string, state = 'open') {
        const params = new URLSearchParams();
        if (window.$tenantName) params.set('tenant_id', window.$tenantName);
        params.set('state', state);
        const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/pull-requests?${params}`;
        const response = await deepagentsApi.get(url);
        if (response.status === 200) return response.data;
        throw new Error(response.data?.message || 'Failed to fetch pull requests');
    }

    async getSkillPrFiles(
        skillName: string,
        prNumber: number
    ): Promise<{ filename: string; status: string; additions: number; deletions: number; patch?: string }[]> {
        try {
            const params = new URLSearchParams();
            if (window.$tenantName) params.set('tenant_id', window.$tenantName);
            const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/pull-requests/${prNumber}/files?${params}`;
            const response = await deepagentsApi.get(url);
            if (response.status === 200) return response.data?.files ?? response.data ?? [];
            return [];
        } catch {
            return [];
        }
    }

    async mergeSkillPullRequest(skillName: string, prNumber: number, message?: string) {
        const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/pull-requests/${prNumber}/merge`;
        const response = await deepagentsApi.post(url, {
            tenant_id: window.$tenantName,
            message: message || `Merge pull request #${prNumber}`,
            auto_sync: true
        });
        if (response.status === 200) return response.data;
        throw new Error(response.data?.message || 'Merge failed');
    }

    async getSkillBranchFiles(skillName: string, branch: string): Promise<any> {
        try {
            const params = new URLSearchParams();
            params.set('branch', branch);
            if (window.$tenantName) params.set('tenant_id', window.$tenantName);
            const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/branches/files?${params}`;
            const response = await deepagentsApi.get(url);
            if (response.status === 200) {
                return response.data;
            }
            return null;
        } catch (error) {
            console.error('원격 브랜치 파일 목록 조회 실패:', error);
            return null;
        }
    }

    async getSkillBranchFile(skillName: string, branch: string, filePath: string): Promise<any> {
        try {
            const params = new URLSearchParams();
            params.set('branch', branch);
            if (window.$tenantName) params.set('tenant_id', window.$tenantName);
            const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/branches/files/${encodeURIComponent(
                filePath
            )}?${params}`;
            const response = await deepagentsApi.get(url);
            if (response.status === 200) {
                return response.data;
            }
            return null;
        } catch (error) {
            console.error('원격 브랜치 파일 조회 실패:', error);
            return null;
        }
    }

    async getSkillInheritance(
        skillName: string
    ): Promise<{ skill: string; extends: string[]; chain: { name: string }[]; warnings?: string[] } | null> {
        try {
            const params = new URLSearchParams();
            if (window.$tenantName) params.set('tenant_id', window.$tenantName);
            const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/inheritance?${params}`;
            const response = await deepagentsApi.get(url);
            if (response.status === 200) return response.data;
            return null;
        } catch {
            return null;
        }
    }

    async syncSkill(skillName: string) {
        const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/sync`;
        const response = await deepagentsApi.post(url, { tenant_id: window.$tenantName });
        if (response.status === 200) {
            return response.data;
        }
        throw new Error(response.data?.message || 'Sync failed');
    }

    async getSkillOwner(skillName: string): Promise<string | null> {
        try {
            const tenantId = window.$tenantName;
            const row: any = await storage.getObject('tenant_skills', {
                match: { tenant_id: tenantId, skill_name: skillName }
            });
            return row?.owner_id ?? null;
        } catch (error) {
            return null;
        }
    }

    async getTenantSkillOwners(tenantId: string): Promise<Array<{ skill_name: string; owner_id: string | null }>> {
        try {
            const rows: any[] = await storage.list('tenant_skills', {
                match: { tenant_id: tenantId }
            });
            return (Array.isArray(rows) ? rows : []).map((row: any) => ({
                skill_name: row.skill_name,
                owner_id: row.owner_id ?? null
            }));
        } catch (error) {
            console.error('테넌트 스킬 소유자 목록 조회 실패:', error);
            return [];
        }
    }

    // ============================================================
    // 핸드오버 (업무 이관) — DB: handover_events
    //
    // 채팅방에서 다음 담당자에게 일을 넘기는 명시적 인계(chat_handover)와,
    // 에이전트에게 암묵적으로 위임되는 흐름(agent_delegation)을 같은 이벤트
    // 로그에 쌓는다. 사람과 에이전트는 모두 users 테이블의 리소스이므로
    // 구분하지 않고 하나의 핸드오버 네트워크로 기록한다.
    // process-miner 서비스가 이 로그로부터 조직도/프로세스를 도출한다.
    // ============================================================

    /**
     * 방이 속한 핸드오버 체인의 case_id 를 구한다.
     * 이 방으로 인계받은 이력이 있으면 그 case_id 를 승계하고,
     * 없으면 이 방이 체인의 루트이므로 방 id 자체가 case_id 가 된다.
     */
    async resolveHandoverCaseId(roomId: string): Promise<string> {
        const origin = await this.resolveOriginRoomId(roomId);
        return origin.caseId;
    }

    /**
     * 이 방이 속한 인계 스레드의 뿌리를 찾는다.
     *
     * 이메일이 References/In-Reply-To 로 루트 Message-ID 를 앞으로 끌고 가듯,
     * 인계도 origin_room_id 를 인계받는 방의 context 에 심어 전파한다.
     * 그래서 1순위는 방 자신이 들고 있는 값(조회 불필요, 로그 유실에도 견딤)이고,
     * 2순위가 handover_events 역추적, 마지막이 "이 방이 곧 뿌리".
     */
    async resolveOriginRoomId(roomId: string): Promise<{ originRoomId: string; caseId: string }> {
        if (!roomId) throw new Error('roomId is required');

        // 1) 방 context 에 실려 온 값 (전파된 스레드 헤더)
        try {
            const { data: room } = await window.$supabase.from('chat_rooms').select('context').eq('id', roomId).maybeSingle();
            const h = (room as any)?.context?.handover;
            if (h?.origin_room_id) {
                return { originRoomId: h.origin_room_id, caseId: h.case_id || h.origin_room_id };
            }
        } catch (e) {
            console.warn('[handover] 방 context 조회 실패, 이벤트 로그로 역추적:', e);
        }

        // 2) 이벤트 로그 역추적 (context 가 비어 있는 과거 방 대비)
        try {
            const { data } = await window.$supabase
                .from('handover_events')
                .select('case_id, origin_room_id')
                .eq('tenant_id', window.$tenantName)
                .eq('to_room_id', roomId)
                .order('occurred_at', { ascending: true })
                .limit(1);
            const row = Array.isArray(data) && data.length ? data[0] : null;
            if (row) {
                const origin = row.origin_room_id || row.case_id || roomId;
                return { originRoomId: origin, caseId: row.case_id || origin };
            }
        } catch (e) {
            console.warn('[handover] 이벤트 역추적 실패, 이 방을 뿌리로 간주:', e);
        }

        // 3) 인계받은 적이 없다 = 이 방이 스레드의 시작점
        return { originRoomId: roomId, caseId: roomId };
    }

    /**
     * 한 스레드(origin_room_id 기준)의 인계 전체를 시간순으로 반환한다.
     * Gmail 의 forward 묶음처럼, 여러 방에 걸친 인계가 하나로 모인다.
     */
    async getHandoverThread(originRoomId: string): Promise<any[]> {
        if (!originRoomId) return [];
        try {
            const { data, error } = await window.$supabase
                .from('handover_events')
                .select('*')
                .eq('tenant_id', window.$tenantName)
                .eq('origin_room_id', originRoomId)
                .order('occurred_at', { ascending: true });
            if (error) throw error;
            return Array.isArray(data) ? data : [];
        } catch (e) {
            console.warn('[handover] 인계 스레드 조회 실패:', e);
            return [];
        }
    }

    /**
     * 인계 스레드에 속한 방인가(이 방에서 넘겼거나 이 방으로 받았다).
     * 다음 사람(사람의 '이전 대화', 에이전트의 앞선 대화)이 이 방 대화를 방 id 로 읽으므로 지우면 맥락이 사라진다.
     */
    async isHandoverThreadRoom(roomId: string): Promise<boolean> {
        if (!roomId) return false;
        const { data, error } = await window.$supabase
            .from('handover_events')
            .select('id')
            .eq('tenant_id', window.$tenantName)
            .eq('source', 'chat_handover')
            .or(`from_room_id.eq.${roomId},to_room_id.eq.${roomId}`)
            .limit(1);
        if (error) throw error;
        return Array.isArray(data) && data.length > 0;
    }

    /**
     * 방을 내 대화목록에서 없앤다. 인계 스레드에 속한 방은 지우지 않고 참여자에서 나만 뺀다
     * (목록은 내가 참여자인 방만 보인다). 그 밖의 방은 예전처럼 대화와 함께 지운다.
     * 스레드 여부를 확인하지 못하면 지우지 않고 오류를 낸다 — 스레드 방을 잘못 지우면 되돌릴 수 없다.
     */
    async removeChatRoom(roomId: string): Promise<'hidden' | 'deleted'> {
        if (!roomId) throw new Error('roomId is required');
        if (await this.isHandoverThreadRoom(roomId)) {
            const uid = localStorage.getItem('uid');
            const email = localStorage.getItem('email');
            const { data: room, error: readError } = await window.$supabase
                .from('chat_rooms')
                .select('participants')
                .eq('id', roomId)
                .maybeSingle();
            if (readError) throw readError;
            const participants = (Array.isArray(room?.participants) ? room.participants : []).filter(
                (p: any) => !((uid && p?.id === uid) || (email && p?.email === email))
            );
            const { error } = await window.$supabase.from('chat_rooms').update({ participants }).eq('id', roomId);
            if (error) throw error;
            return 'hidden';
        }
        await this.delete(`db://chats/${roomId}`, { key: 'id' });
        await this.delete(`db://chat_rooms/${roomId}`, { key: 'id' });
        return 'deleted';
    }

    /** 한 케이스의 인계 체인을 시간순으로 반환 */
    async getHandoverChain(caseId: string): Promise<any[]> {
        if (!caseId) return [];
        try {
            const { data, error } = await window.$supabase
                .from('handover_events')
                .select('*')
                .eq('tenant_id', window.$tenantName)
                .eq('case_id', caseId)
                .order('occurred_at', { ascending: true });
            if (error) throw error;
            return Array.isArray(data) ? data : [];
        } catch (e) {
            console.warn('[handover] 인계 체인 조회 실패:', e);
            return [];
        }
    }

    /** 체인의 직전 이벤트로부터 경과한 초 (병목 분석용) */
    private async computeHandoverLatency(caseId: string): Promise<number | null> {
        try {
            const { data } = await window.$supabase
                .from('handover_events')
                .select('occurred_at')
                .eq('tenant_id', window.$tenantName)
                .eq('case_id', caseId)
                .order('occurred_at', { ascending: false })
                .limit(1);
            const prev = Array.isArray(data) && data.length ? data[0]?.occurred_at : null;
            if (!prev) return null;
            const delta = (Date.now() - new Date(prev).getTime()) / 1000;
            return delta >= 0 ? Math.round(delta) : null;
        } catch {
            return null;
        }
    }

    /**
     * 채팅방에서의 명시적 인계.
     * 산출물 영속화 → 수신자 방 생성 → 브리핑 메시지 → 첨부 이관 →
     * ad-hoc 작업 생성 → 이벤트 기록 → 알림 순으로 진행한다.
     *
     * 어느 단계가 실패해도 이미 만들어진 것은 되돌리지 않는다(보상 트랜잭션 없음).
     * 대신 필수 단계(방/작업/이벤트)는 실패 시 즉시 throw 하고, 부가 단계
     * (첨부·알림)는 경고만 남기고 진행한다.
     */
    /**
     * 스레드가 시작된 방의 이름. 보낸 방이 이미 인계받은 방이면 그 방 context 에 실린 값을 쓴다
     * (조회 없이 승계). 없으면 시작 방을 한 번 조회한다.
     */
    async resolveOriginRoomName(originRoomId: string, fromRoomId: string, sourceRoom?: any): Promise<string> {
        const carried = sourceRoom?.context?.handover?.origin_room_name;
        if (carried) return String(carried);
        if (originRoomId === fromRoomId && sourceRoom?.name) return String(sourceRoom.name);
        try {
            const { data } = await window.$supabase.from('chat_rooms').select('name').eq('id', originRoomId).maybeSingle();
            return data?.name ? String(data.name) : '';
        } catch (e) {
            return '';
        }
    }

    async createChatHandover(payload: {
        fromRoomId: string;
        caseId?: string;
        toUser: { id: string; name?: string; email?: string; isAgent?: boolean; agentOrch?: string; agentMode?: string; role?: string };
        doneLabel?: string;
        nextActivityLabel: string;
        instruction?: string;
        reason?: string;
        dueDate?: string | null;
        artifacts?: Array<{ type: string; ref?: string; name?: string; storagePath?: string; content?: string }>;
        carryAgents?: boolean;
        sourceRoom?: any;
        // 한 번의 인계로 여러 명에게 넘길 때 그 행들을 묶는 값. 한 사람에게 넘기면 없다.
        groupId?: string | null;
        // 넘기는 방의 인계 커밋(prepareHandoverSnapshot). 병렬 인계는 한 번 만들어 받는 사람마다 쓴다.
        snapshot?: HandoverSnapshot;
    }): Promise<{ caseId: string; toRoomId: string; toTaskId: string; eventId: string }> {
        const tenantId = window.$tenantName;
        const fromUserId = localStorage.getItem('uid') || localStorage.getItem('email') || '';
        const fromUserName = localStorage.getItem('userName') || '';
        const toUserId = payload.toUser?.id;
        if (!payload.fromRoomId) throw new Error('fromRoomId is required');
        if (!toUserId) throw new Error('인계 대상이 지정되지 않았습니다.');

        // 스레드 뿌리를 확정한다. 이 값이 수신자 방으로 전파되어 인계가 한 묶음으로 모인다.
        const thread = await this.resolveOriginRoomId(payload.fromRoomId);
        const originRoomId = thread.originRoomId;
        const caseId = payload.caseId || thread.caseId;
        const toRoomId = this.uuid();
        const toTaskId = this.uuid();
        const artifacts = Array.isArray(payload.artifacts) ? payload.artifacts : [];

        // 1) 넘기는 방 작업 상태를 커밋하고(병렬 인계면 이미 한 번 만들어 왔다), 고른 산출물을 정한다.
        //    받는 방에는 파일을 올리지 않는다. 받는 방 브랜치가 그 커밋에서 시작하고, 받는 쪽 에이전트는
        //    첫 턴에 브랜치를 작업 폴더로 펼친다.
        const snapshot = payload.snapshot || (await this.prepareHandoverSnapshot(payload.fromRoomId, artifacts));
        const artifactRefs: any[] = await this.handoverArtifactRefs(snapshot, toRoomId);

        // 2) 수신자 방 생성 — 현재 방의 에이전트를 함께 넘길 수 있다.
        const sourceParticipants: any[] = Array.isArray(payload.sourceRoom?.participants) ? payload.sourceRoom.participants : [];
        const carriedAgents = payload.carryAgents ? sourceParticipants.filter((p: any) => p?.isAgent || p?.is_agent) : [];
        const participants = [
            { id: toUserId, name: payload.toUser?.name || '', email: payload.toUser?.email || '', isAgent: !!payload.toUser?.isAgent },
            ...carriedAgents.filter((a: any) => a?.id !== toUserId)
        ];
        // 사람에게 넘긴 방에 에이전트가 하나도 없으면 기본 Process GPT Agent 를 함께 넣는다. 새 방은 받는 사람이
        // 에이전트와 이어서 일하는 대화방이고, 참가자가 받는 사람 하나뿐인 방은 대화 목록에 보이지 않는다.
        if (!participants.some((p: any) => p?.isAgent || p?.is_agent)) {
            participants.push({ ...processGptAgent, name: processGptAgent.username, isAgent: true } as any);
        }
        // 에이전트에게 넘기면 넘긴 사람도 방에 남는다. 에이전트는 다음 담당자에게 스스로
        // 인계하지 못하므로, 결과를 받아 이어 넘길 사람이 없으면 스레드가 거기서 끊긴다.
        if (payload.toUser?.isAgent && fromUserId && fromUserId !== toUserId) {
            participants.push({ id: fromUserId, name: fromUserName || '', email: localStorage.getItem('email') || '', isAgent: false });
        }
        // 받는 방 이름에 이 업무가 시작된 방 이름을 붙인다. '다음 할 일' 만으로 지으면
        // 받는 사람 목록에 '견적 검토' 가 건마다 쌓여 어느 건인지 구분할 수 없다.
        const originRoomName = await this.resolveOriginRoomName(originRoomId, payload.fromRoomId, payload.sourceRoom);

        // 3) 브리핑 메시지 — 수신자가 방에 들어오자마자 맥락을 잡을 수 있게
        const briefing = this.buildHandoverBriefing({
            fromUserName,
            doneLabel: payload.doneLabel,
            nextActivityLabel: payload.nextActivityLabel,
            instruction: payload.instruction,
            reason: payload.reason,
            artifactRefs
        });
        // 받는 사람에게는 읽지 않은 방으로 보이게 하고, 방을 열면 읽음으로 바뀌게 한다.
        // 예전에는 미리보기를 'NEW' 로 두었는데, 목록은 'NEW' 를 읽음 여부와 상관없이
        // 안 읽음으로 칠하고 브리핑은 chats 에만 쓰여 미리보기가 바뀌지 않아, 열어도 계속 안 읽음이었다.
        for (const p of participants) {
            if (!p.isAgent && p.id !== fromUserId) p.isExistUnReadMessage = true;
        }
        const newRoom = {
            id: toRoomId,
            tenant_id: tenantId,
            name: originRoomName ? `${payload.nextActivityLabel} · ${originRoomName}` : payload.nextActivityLabel,
            participants,
            primary_agent_id: payload.toUser?.isAgent ? toUserId : payload.sourceRoom?.primary_agent_id || null,
            message: { msg: briefing.replace(/\s+/g, ' ').trim().substring(0, 50), type: 'handover', createdAt: new Date().toISOString() },
            context: {
                handover: {
                    // 이메일의 References 헤더처럼 스레드 뿌리를 그대로 물려준다.
                    // 다음 인계 때 이 값이 조회 없이 바로 승계된다.
                    origin_room_id: originRoomId,
                    origin_room_name: originRoomName || null,
                    case_id: caseId,
                    from_room_id: payload.fromRoomId,
                    from_user_id: fromUserId,
                    from_user_name: fromUserName,
                    group_id: payload.groupId || null,
                    base_commit_id: snapshot.baseCommitId,
                    artifact_refs: artifactRefs.map(({ content, ...r }) => r)
                }
            }
        };
        await storage.putObject('chat_rooms', newRoom, { onConflict: 'id' });

        // 받는 방 브랜치: 넘기는 방의 인계 커밋에서, 고른 산출물만 담아 시작한다.
        await worktree.createBranchFrom(window.$supabase, {
            repoId: snapshot.repoId,
            roomId: toRoomId,
            baseCommitId: snapshot.baseCommitId,
            tree: snapshot.selectedTree,
            authorId: fromUserId
        });

        // 넘긴 파일을 브리핑에 작업 폴더 항목으로 싣는다. 방을 열면 작업 폴더에 뜨고,
        // 다음 인계 때 후보로 다시 잡힌다.
        const workspaceFiles = artifactRefs
            .map((r) => ({ r, content: r.is_text ? r.content || '' : '' }))
            .filter(({ r }) => r.workspace_path)
            .map(({ r, content }) => {
                const entry: any = {
                    path: r.workspace_path,
                    name: r.name,
                    ext: (r.name.split('.').pop() || '').toLowerCase(),
                    content,
                    op: 'create',
                    truncated: false,
                    status: 'done'
                };
                if (!r.is_text) {
                    entry.document = true;
                    entry.url = r.url || '';
                    entry.file_id = '';
                    entry.size_bytes = r.size_bytes || 0;
                }
                return entry;
            });
        try {
            await storage.putObject('chats', {
                uuid: this.uuid(),
                id: toRoomId,
                tenant_id: tenantId,
                messages: {
                    role: 'system',
                    name: fromUserName,
                    email: localStorage.getItem('email') || '',
                    content: briefing,
                    timeStamp: new Date().toISOString(),
                    handover: { origin_room_id: originRoomId, case_id: caseId, from_room_id: payload.fromRoomId, group_id: payload.groupId || null },
                    ...(workspaceFiles.length ? { workspaceFiles } : {})
                }
            });
        } catch (e) {
            console.warn('[handover] 브리핑 메시지 저장 실패:', e);
        }

        // 5) ad-hoc 작업 생성 — 수신자의 할일에 뜨고, 에이전트면 폴러가 바로 집어간다.
        const queryLines = [
            `[Handover] ${fromUserName || fromUserId} 님이 넘긴 업무`,
            payload.doneLabel ? `[Done] ${payload.doneLabel}` : '',
            `[Instruction]\n${payload.instruction || payload.nextActivityLabel}`,
            workspaceFiles.length ? `[Files]\n넘겨받은 파일은 작업 폴더에 있습니다.\n${workspaceFiles.map((f: any) => `- ${f.path}`).join('\n')}` : '',
            artifactRefs.length ? `[InputData]\n${JSON.stringify(artifactRefs.map(({ content, ...r }) => r))}` : '',
            `[ChatRoom] ${toRoomId}`
        ].filter(Boolean);
        // 항상 TODO 로 만든다. putWorklist 는 IN_PROGRESS 일 때 bpm_proc_inst 를
        // 함께 갱신하는데, ad-hoc 인계에는 인스턴스가 없어 그 경로를 타면 안 된다.
        await this.putWorklist(toTaskId, {
            taskId: toTaskId,
            endpoint: toUserId,
            title: payload.nextActivityLabel,
            name: payload.nextActivityLabel,
            tracingTag: `handover_${toTaskId}`,
            description: payload.instruction || payload.nextActivityLabel,
            status: 'TODO',
            dueDate: payload.dueDate || null,
            adhoc: true,
            referenceIds: [payload.fromRoomId]
        });
        // putWorklist 가 다루지 않는 필드(query·에이전트 라우팅)를 채운다.
        // 받은 일은 바로 진행 중이다. 할 일 화면은 TODO 를 불러오지 않아, TODO 로 두면 받은 사람의
        // 업무 목록에 뜨지 않고 끝낼 수도 없다. 사람 할 일은 agent_mode 가 없어 폴러가 집지 않는다.
        // 에이전트 대상이면 폴러(fetch_pending_task)가 집어가도록 라우팅 필드를 함께 채운다.
        const followUp: any = { query: queryLines.join('\n\n'), status: 'IN_PROGRESS' };
        if (payload.toUser?.isAgent) {
            followUp.agent_orch = payload.toUser.agentOrch || 'deepagents';
            followUp.agent_mode = payload.toUser.agentMode || 'COMPLETE';
        }
        try {
            await this.putWorkItem(toTaskId, followUp);
        } catch (e) {
            console.warn('[handover] 작업 부가 필드 설정 실패:', e);
        }

        // 6) 이벤트 기록
        const eventId = this.uuid();
        const latency = await this.computeHandoverLatency(caseId);
        await storage.putObject('handover_events', {
            id: eventId,
            tenant_id: tenantId,
            case_id: caseId,
            origin_room_id: originRoomId,
            source: 'chat_handover',
            is_explicit: true,
            from_room_id: payload.fromRoomId,
            to_room_id: toRoomId,
            to_task_id: toTaskId,
            from_user_id: fromUserId,
            from_user_name: fromUserName,
            from_is_agent: false,
            to_user_id: toUserId,
            to_user_name: payload.toUser?.name || null,
            to_role: payload.toUser?.role || null,
            to_is_agent: !!payload.toUser?.isAgent,
            agent_orch: payload.toUser?.isAgent ? payload.toUser.agentOrch || 'deepagents' : null,
            activity_label: payload.doneLabel || null,
            next_activity_label: payload.nextActivityLabel,
            instruction: payload.instruction || null,
            reason: payload.reason || null,
            artifact_refs: artifactRefs.map(({ content, ...r }) => r),
            base_commit_id: snapshot.baseCommitId,
            participant_agents: carriedAgents.map((a: any) => ({ id: a?.id, name: a?.name })),
            handover_latency_sec: latency,
            group_id: payload.groupId || null,
            occurred_at: new Date().toISOString()
        });

        // 6-1) 넘긴 사람이 이 방에서 받은 할 일은 넘기는 순간 끝난 것이다. 화면에서는 일을 마치고
        //      넘겼는데 할 일이 TODO 로 남으면, 그 스레드가 끝났는지 기록으로 판단할 수 없다.
        await this.completeReceivedHandoverTask(payload.fromRoomId, fromUserId);

        // 7) 알림
        await this.sendNotification({
            userId: toUserId,
            type: 'handover',
            title: `[업무 인계] ${payload.nextActivityLabel}`,
            description: `${fromUserName || fromUserId} 님이 업무를 넘겼습니다.`,
            url: `/chat?roomId=${toRoomId}`,
            fromUserId: localStorage.getItem('email') || undefined
        });

        return { caseId, toRoomId, toTaskId, eventId };
    }

    /** 인계할 산출물의 내용. 글은 그대로, 파일은 주소나 저장소 경로에서 받아 온다. 못 받으면 null. */
    private async readHandoverArtifact(a: any): Promise<Blob | null> {
        if (typeof a?.content === 'string' && a.content.length > 0) {
            return new Blob([a.content], { type: 'text/plain;charset=utf-8' });
        }
        const source = (a?.url || a?.storagePath || '').toString();
        if (!source) return null;
        if (/^https?:\/\//.test(source) || source.startsWith('/')) {
            const res = await fetch(source);
            return res.ok ? await res.blob() : null;
        }
        // files 버킷은 공개다. 저장소 조회 정책 없이도 받을 수 있게 공개 주소로 받는다.
        const publicUrl = window.$supabase.storage.from('files').getPublicUrl(source.replace(/^files\//, ''))?.data?.publicUrl;
        if (!publicUrl) return null;
        const res = await fetch(publicUrl);
        return res.ok ? await res.blob() : null;
    }

    /**
     * 인계 순간 넘기는 방 작업 상태를 커밋하고, 받는 방에 넘길 tree(고른 경로만)를 정한다.
     * 병렬 인계는 이것을 한 번 만들어 받는 사람마다 쓴다(넘기는 방 커밋은 한 번).
     *
     * - 브랜치 파일(type 'branch_file')은 경로 그대로 고른다.
     * - 화면에만 있던 작업 폴더 파일(브랜치가 없는 예전 방)은 넘기는 방 커밋에 넣는다.
     * - 첨부·지식 문서는 내용을 객체로 올려 받는 방 tree 에만 넣는다.
     * 브랜치가 없는 방(스레드 시작 방·예전 방)은 그 방 작업 폴더로 저장소·브랜치를 만든다.
     * merge 를 주면(합류) 병합 tree 를 parents 와 함께 넘기는 방에 커밋한다.
     */
    async prepareHandoverSnapshot(
        fromRoomId: string,
        artifacts: any[] = [],
        opts: { merge?: { parents: string[]; tree: Record<string, any> } } = {}
    ): Promise<HandoverSnapshot> {
        const sb = window.$supabase;
        const tenantId = window.$tenantName;
        const authorId = localStorage.getItem('uid') || localStorage.getItem('email') || null;
        const { originRoomId } = await this.resolveOriginRoomId(fromRoomId);

        const selectedPaths: string[] = [];
        const workFiles: Record<string, any> = {};
        const extras: Record<string, any> = {};
        for (const a of artifacts || []) {
            if (a?.type === 'branch_file') {
                selectedPaths.push(a.ref);
                continue;
            }
            try {
                const blob = await this.readHandoverArtifact(a);
                if (!blob) continue;
                const isWork = a.type === 'workspace_file';
                const path = isWork ? workspaceRelPath(fromRoomId, a.ref, a.name) : handoverFileName(a.name || a.ref);
                const entry = await worktree.putObject(sb, tenantId, blob, path);
                (isWork ? workFiles : extras)[path] = entry;
                selectedPaths.push(path);
            } catch (e) {
                console.warn('[handover] 산출물을 담지 못함:', a?.name || a?.ref, e);
            }
        }

        let branch = await worktree.getBranch(sb, fromRoomId);
        let baseCommitId: string;
        let baseTree: Record<string, any>;
        if (!branch) {
            branch = await worktree.ensureRoomBranch(sb, {
                tenantId,
                originRoomId,
                roomId: fromRoomId,
                authorId,
                initialTree: async () => ({ ...(await worktree.roomFolderEntries(sb, tenantId, fromRoomId)), ...workFiles })
            });
            const head = await worktree.getCommit(sb, branch.head_commit_id);
            baseCommitId = head.id;
            baseTree = head.tree || {};
        } else {
            const merge = opts.merge;
            const res = await worktree.commitRoom(sb, {
                roomId: fromRoomId,
                reason: merge ? 'merge' : 'handover',
                authorId,
                parents: merge ? merge.parents : null,
                change: async (tree: any, current: any) =>
                    merge
                        ? { ...merge.tree, ...workFiles }
                        : {
                              ...tree,
                              ...(await worktree.roomFolderEntries(sb, tenantId, fromRoomId, current.head?.created_at)),
                              ...workFiles
                          }
            });
            baseCommitId = res.commitId;
            baseTree = res.tree;
        }

        // 첨부·지식 문서 이름이 브랜치 파일과 겹치면 번호를 붙인다.
        const selectedTree: Record<string, any> = worktree.pickTree(baseTree, selectedPaths);
        for (const [path, entry] of Object.entries(extras)) {
            let p = path;
            for (let n = 2; selectedTree[p] && selectedTree[p].sha256 !== entry.sha256; n++) {
                const dot = path.lastIndexOf('.');
                p = dot > 0 ? `${path.slice(0, dot)} (${n})${path.slice(dot)}` : `${path} (${n})`;
            }
            selectedTree[p] = entry;
        }
        return { originRoomId, repoId: branch.repo_id, baseCommitId, baseTree, selectedTree };
    }

    /**
     * 합류 판정. 이 방에서 마지막으로 넘긴 인계가 여러 명에게 나눠 준 묶음이면, 이번 인계는 그 갈래들을
     * 모으는 합류다(작업 흐름 그림의 합류 규칙과 같다). 기준은 묶음을 나눈 커밋이고, 이 방 head 와 갈래
     * 브랜치 head 들을 3-way 로 비교한다. 합류가 아니거나 예전(복사) 인계면 null.
     */
    async getHandoverMerge(roomId: string): Promise<any | null> {
        const sb = window.$supabase;
        const { data: events } = await sb
            .from('handover_events')
            .select('to_room_id, to_user_name, next_activity_label, group_id, base_commit_id, occurred_at')
            .eq('tenant_id', window.$tenantName)
            .eq('source', 'chat_handover')
            .eq('from_room_id', roomId)
            .order('occurred_at', { ascending: false });
        const latest = (events || [])[0];
        if (!latest?.group_id || !latest.base_commit_id) return null;
        const group = (events || []).filter((e: any) => e.group_id === latest.group_id);
        const [mine, base] = await Promise.all([worktree.getBranchHead(sb, roomId), worktree.getCommit(sb, latest.base_commit_id)]);
        if (!mine || !base) return null;
        const baseTree = base.tree || {};
        const sides: any[] = [{ key: roomId, label: '', mine: true, tree: mine.tree }];
        const parents: string[] = [];
        for (const e of group.reverse()) {
            const branch = await worktree.getBranchHead(sb, e.to_room_id);
            if (!branch) continue;
            // 갈래가 시작한 tree: 고른 것만 넘겼으면 기준 커밋을 부모로 그 방에 만든 분기 커밋, 다 넘겼으면 기준 커밋.
            const commits = await worktree.listRoomCommits(sb, e.to_room_id);
            const start =
                commits.find((c: any) => c.reason === 'handover' && (c.parents || [])[0] === base.id) ||
                (branch.branch.base_commit_id === base.id ? base : null);
            if (!start) continue;
            sides.push({
                key: e.to_room_id,
                label: [e.to_user_name, e.next_activity_label].filter(Boolean).join(' · '),
                tree: worktree.sideTree(baseTree, start.tree, branch.tree)
            });
            parents.push(branch.branch.head_commit_id);
        }
        if (!parents.length) return null;
        const { tree, conflicts } = worktree.mergeTrees(baseTree, sides);
        return { groupId: latest.group_id, baseCommitId: base.id, baseTree, sides, parents, tree, conflicts };
    }

    /** 합류 선택(경로 → 갈래 방 id)을 반영한 병합 tree. 고르지 않은 충돌이 남으면 오류. */
    resolveHandoverMerge(merge: any, choices: Record<string, string> = {}): { parents: string[]; tree: Record<string, any> } {
        const { tree, conflicts } = worktree.mergeTrees(merge.baseTree, merge.sides, choices);
        if (conflicts.length) throw new Error(`충돌 파일을 골라 주세요: ${conflicts.map((c: any) => c.path).join(', ')}`);
        return { parents: merge.parents, tree };
    }

    /** 받는 방에 넘긴 산출물. 받는 방 작업 폴더 경로와 내용 객체 주소, 글이면 내용을 함께 싣는다. */
    private async handoverArtifactRefs(snapshot: HandoverSnapshot, toRoomId: string): Promise<any[]> {
        const sb = window.$supabase;
        const tenantId = window.$tenantName;
        const refs: any[] = [];
        for (const [path, entry] of Object.entries(snapshot.selectedTree || {})) {
            const isText = worktree.isTextEntry(path, entry);
            let content = '';
            if (isText && (entry as any).size <= 512 * 1024) {
                try {
                    content = (await (await worktree.readObject(sb, tenantId, entry))?.text()) || '';
                } catch (e) {
                    /* 내용 없이 경로만 싣는다 */
                }
            }
            refs.push({
                type: 'branch_file',
                ref: path,
                name: path.split('/').pop(),
                sha256: (entry as any).sha256,
                size_bytes: (entry as any).size,
                url: worktree.objectUrl(sb, tenantId, entry),
                workspace_path: `/workspace/.bpmn/${toRoomId}/${path}`,
                is_text: isText,
                content
            });
        }
        return refs;
    }

    /** 방 브랜치 산출물: 이 방 head 파일과, 같은 스레드 다른 방 브랜치들(읽기 전용). 브랜치가 없으면 null. */
    async getRoomArtifactBranches(roomId: string): Promise<any | null> {
        const sb = window.$supabase;
        const mine = await worktree.getBranch(sb, roomId);
        if (!mine) return null;
        const heads = await worktree.listBranchHeads(sb, mine.repo_id);
        const roomIds = heads.map((h: any) => h.branch.room_id);
        const { data: rooms } = await sb.from('chat_rooms').select('id, name, participants').in('id', roomIds);
        const roomName: Record<string, string> = {};
        for (const r of rooms || []) roomName[r.id] = r.name || '';
        const { data: events } = await sb
            .from('handover_events')
            .select('to_room_id, to_user_name, next_activity_label, from_room_id, group_id, occurred_at')
            .eq('tenant_id', window.$tenantName)
            .eq('source', 'chat_handover')
            .in('to_room_id', roomIds);
        const eventByRoom: Record<string, any> = {};
        for (const e of events || []) eventByRoom[e.to_room_id] = e;
        return {
            repoId: mine.repo_id,
            roomId,
            branches: heads.map((h: any) => ({
                roomId: h.branch.room_id,
                roomName: roomName[h.branch.room_id] || '',
                event: eventByRoom[h.branch.room_id] || null,
                mine: h.branch.room_id === roomId,
                headCommitId: h.branch.head_commit_id,
                baseCommitId: h.branch.base_commit_id,
                headAt: h.head?.created_at || null,
                tree: h.head?.tree || {},
                changes: worktree.branchChanges(h)
            }))
        };
    }

    /** 방 브랜치 커밋 이력(최신 먼저). */
    async getRoomArtifactCommits(roomId: string): Promise<any[]> {
        return worktree.listRoomCommits(window.$supabase, roomId);
    }

    async getArtifactCommit(commitId: string): Promise<any | null> {
        return worktree.getCommit(window.$supabase, commitId);
    }

    /** 내용 객체 주소. */
    artifactObjectUrl(entry: any): string {
        return worktree.objectUrl(window.$supabase, window.$tenantName, entry);
    }

    /** 받은 할 일을 완료하면 그 방 작업 상태를 커밋한다(바뀐 것이 없으면 커밋하지 않는다). */
    async commitReceivedTaskState(taskId: string): Promise<void> {
        try {
            if (!taskId) return;
            const { data } = await window.$supabase
                .from('handover_events')
                .select('to_room_id')
                .eq('tenant_id', window.$tenantName)
                .eq('source', 'chat_handover')
                .eq('to_task_id', taskId)
                .maybeSingle();
            if (!data?.to_room_id) return;
            await this.commitRoomTaskDone(data.to_room_id);
        } catch (e) {
            console.warn('[handover] 할 일 완료 커밋 실패:', e);
        }
    }

    private async commitRoomTaskDone(roomId: string): Promise<void> {
        await worktree.commitRoomWorkState(window.$supabase, {
            tenantId: window.$tenantName,
            roomId,
            reason: 'task_done',
            authorId: localStorage.getItem('uid') || localStorage.getItem('email') || null
        });
    }

    /**
     * 화면에서 고친 작업 파일을 그 방 브랜치에 바로 커밋한다. 방 폴더 밖 경로나 브랜치 없는 방은 null.
     * path 는 화면의 작업 파일 경로(`/workspace/.bpmn/{방}/…`)다.
     */
    async commitEditedArtifact(roomId: string, path: string, content: string): Promise<any | null> {
        const treePath = worktree.treePathOf(path, roomId);
        if (!treePath) return null;
        return worktree.commitEditedFile(window.$supabase, {
            tenantId: window.$tenantName,
            roomId,
            path: treePath,
            content,
            authorId: localStorage.getItem('uid') || localStorage.getItem('email') || null
        });
    }

    /** 이 방으로 내가 받은 인계 할 일을 끝낸다. 에이전트가 받은 할 일은 에이전트가 끝낸다. */
    async completeReceivedHandoverTask(roomId: string, userId: string): Promise<void> {
        try {
            if (!roomId || !userId) return;
            const { data } = await window.$supabase
                .from('handover_events')
                .select('to_task_id')
                .eq('tenant_id', window.$tenantName)
                .eq('source', 'chat_handover')
                .eq('to_room_id', roomId)
                .eq('to_user_id', userId)
                .eq('to_is_agent', false);
            const rows = (Array.isArray(data) ? data : []).filter((row: any) => row?.to_task_id);
            for (const row of rows) {
                await this.putWorkItem(row.to_task_id, { status: 'DONE', end_date: new Date().toISOString() });
            }
            if (rows.length) await this.commitRoomTaskDone(roomId);
        } catch (e) {
            console.warn('[handover] 받은 할 일 완료 처리 실패:', e);
        }
    }

    /**
     * 에이전트에게 넘긴 방에서, 넘긴 사람이 더 이어 줄 일 없이 업무를 끝낸다.
     * 에이전트의 할 일은 에이전트가 마치면 자동으로 완료돼 그것만으로는 스레드의 끝을 알 수 없다.
     * 이 방으로 들어온 인계 행에 종료 시각을 남긴다.
     */
    async closeHandoverThread(roomId: string): Promise<boolean> {
        if (!roomId) return false;
        const { data, error } = await window.$supabase
            .from('handover_events')
            .update({ closed_at: new Date().toISOString() })
            .eq('tenant_id', window.$tenantName)
            .eq('source', 'chat_handover')
            .eq('to_room_id', roomId)
            .eq('to_is_agent', true)
            .is('closed_at', null)
            .select('id');
        if (error) throw error;
        return Array.isArray(data) && data.length > 0;
    }

    /**
     * 이 방이 에이전트에게 인계한 방이고 업무 종료를 할 수 있는 상태인가.
     * 에이전트가 할 일을 마쳤고, 아직 종료하지 않았고, 이 방에서 다음 사람에게 넘기지도 않았을 때.
     */
    async getHandoverCloseState(roomId: string): Promise<{ canClose: boolean; closed: boolean }> {
        const none = { canClose: false, closed: false };
        try {
            if (!roomId) return none;
            const sb = window.$supabase;
            const { data: ev } = await sb
                .from('handover_events')
                .select('to_task_id, closed_at')
                .eq('tenant_id', window.$tenantName)
                .eq('source', 'chat_handover')
                .eq('to_room_id', roomId)
                .eq('to_is_agent', true)
                .maybeSingle();
            if (!ev?.to_task_id) return none;
            if (ev.closed_at) return { canClose: false, closed: true };
            const { count } = await sb
                .from('handover_events')
                .select('id', { count: 'exact', head: true })
                .eq('tenant_id', window.$tenantName)
                .eq('source', 'chat_handover')
                .eq('from_room_id', roomId);
            if (count) return none;
            const { data: todo } = await sb.from('todolist').select('status').eq('id', ev.to_task_id).maybeSingle();
            const done = ['SUBMITTED', 'DONE', 'COMPLETED'].includes(String(todo?.status || ''));
            return { canClose: done, closed: false };
        } catch (e) {
            return none;
        }
    }

    private buildHandoverBriefing(p: {
        fromUserName?: string;
        doneLabel?: string;
        nextActivityLabel: string;
        instruction?: string;
        reason?: string;
        artifactRefs: any[];
    }): string {
        const lines: string[] = [];
        lines.push(`**${p.fromUserName || '이전 담당자'}** 님이 업무를 넘겼습니다.`);
        lines.push('');
        if (p.doneLabel) {
            lines.push(`### 지금까지 한 일`);
            lines.push(p.doneLabel);
            lines.push('');
        }
        lines.push(`### 다음에 할 일`);
        lines.push(`**${p.nextActivityLabel}**`);
        if (p.instruction) {
            lines.push('');
            lines.push(p.instruction);
        }
        if (p.reason) {
            lines.push('');
            lines.push(`> 인계 사유: ${p.reason}`);
        }
        if (p.artifactRefs.length) {
            lines.push('');
            lines.push(`### 넘겨받은 산출물`);
            for (const a of p.artifactRefs) {
                lines.push(`- ${a.name || a.ref || a.type}`);
            }
        }
        return lines.join('\n');
    }

    /**
     * 에이전트에게 암묵적으로 위임된 순간을 기록한다(버튼 없이 일어나는 인계).
     * 같은 (방, 에이전트, 트리거 메시지) 조합은 유니크 인덱스가 중복을 막으므로
     * 스트림 재접속으로 두 번 호출되어도 안전하다.
     * 기록 자체는 부가 기능이므로 실패해도 throw 하지 않는다.
     */
    async recordAgentDelegation(payload: {
        roomId: string;
        caseId?: string;
        agent: { id: string; name?: string; orchestration?: string; role?: string };
        triggerMessageUuid: string;
        triggerText?: string;
    }): Promise<string | null> {
        try {
            if (!payload.roomId || !payload.agent?.id || !payload.triggerMessageUuid) return null;
            const tenantId = window.$tenantName;
            const thread = await this.resolveOriginRoomId(payload.roomId);
            const caseId = payload.caseId || thread.caseId;
            const fromUserId = localStorage.getItem('uid') || localStorage.getItem('email') || '';
            const eventId = this.uuid();
            const latency = await this.computeHandoverLatency(caseId);

            const { data, error } = await window.$supabase
                .from('handover_events')
                .upsert(
                    {
                        id: eventId,
                        tenant_id: tenantId,
                        case_id: caseId,
                        origin_room_id: thread.originRoomId,
                        source: 'agent_delegation',
                        is_explicit: false,
                        from_room_id: payload.roomId,
                        to_room_id: payload.roomId,
                        from_user_id: fromUserId,
                        from_user_name: localStorage.getItem('userName') || '',
                        from_is_agent: false,
                        to_user_id: payload.agent.id,
                        to_user_name: payload.agent.name || null,
                        to_role: payload.agent.role || null,
                        to_is_agent: true,
                        agent_orch: payload.agent.orchestration || null,
                        activity_label: payload.triggerText ? String(payload.triggerText).slice(0, 500) : null,
                        trigger_message_uuid: payload.triggerMessageUuid,
                        handover_latency_sec: latency,
                        occurred_at: new Date().toISOString()
                    },
                    { onConflict: 'from_room_id,to_user_id,trigger_message_uuid', ignoreDuplicates: true }
                )
                .select('id');
            if (error) throw error;
            return Array.isArray(data) && data.length ? data[0].id : eventId;
        } catch (e) {
            console.warn('[handover] 에이전트 위임 기록 실패:', e);
            return null;
        }
    }

    /**
     * 에이전트 턴이 끝난 시각과 그 턴이 만든 산출물을 채운다.
     * returned_at - occurred_at 이 에이전트 처리 시간이 되고,
     * 이후 사람의 다음 행동까지의 간격이 사람 대기 시간이 된다.
     */
    async completeAgentDelegation(payload: {
        roomId: string;
        agentId: string;
        triggerMessageUuid: string;
        artifacts?: Array<{ type: string; ref?: string; name?: string }>;
    }): Promise<void> {
        try {
            if (!payload.roomId || !payload.agentId || !payload.triggerMessageUuid) return;
            const update: any = { returned_at: new Date().toISOString() };
            if (Array.isArray(payload.artifacts) && payload.artifacts.length) {
                update.artifact_refs = payload.artifacts.map((a) => ({
                    type: a.type,
                    ref: a.ref || null,
                    name: a.name || null,
                    storage_path: null
                }));
            }
            const { error } = await window.$supabase
                .from('handover_events')
                .update(update)
                .eq('tenant_id', window.$tenantName)
                .eq('source', 'agent_delegation')
                .eq('from_room_id', payload.roomId)
                .eq('to_user_id', payload.agentId)
                .eq('trigger_message_uuid', payload.triggerMessageUuid)
                .is('returned_at', null);
            if (error) throw error;
        } catch (e) {
            console.warn('[handover] 에이전트 위임 완료 기록 실패:', e);
        }
    }

    // ============================================================
    // 범용 리소스 PR 워크플로우 (DB: resource_pull_requests / resource_pr_reviews)
    // resourceType: 'skill' | 'proc_def' | 'dmn'
    // ============================================================

    async createResourcePrRecord(
        resourceType: 'skill' | 'bpmn' | 'dmn',
        data: {
            resourceId: string;
            branchName: string;
            baseBranch: string;
            title: string;
            description?: string;
            requesterId: string | string[];
            requesterName?: string;
            gitPrNumber?: number;
            gitPrUrl?: string;
            gitRepoUrl?: string;
            // 깃에만 있던 PR 을 목록에 복구할 때, 실제 생성 시각을 그대로 남긴다.
            // 생략하면 DB 기본값(now())이 들어가 "방금 올라온 요청"처럼 보인다.
            createdAt?: string;
            updatedAt?: string;
        }
    ): Promise<any> {
        const tenantId = window.$tenantName;
        const requesterIds = Array.isArray(data.requesterId) ? data.requesterId : [data.requesterId];
        const record = {
            id: this.uuid(),
            tenant_id: tenantId,
            resource_type: resourceType,
            resource_id: data.resourceId,
            branch_name: data.branchName,
            base_branch: data.baseBranch,
            title: data.title,
            description: data.description || null,
            status: 'OPEN',
            requester_id: requesterIds,
            requester_name: data.requesterName || null,
            git_pr_number: data.gitPrNumber ?? null,
            git_pr_url: data.gitPrUrl ?? null,
            git_repo_url: data.gitRepoUrl ?? null,
            ...(data.createdAt ? { created_at: data.createdAt } : {}),
            ...(data.updatedAt ? { updated_at: data.updatedAt } : {})
        };
        await storage.putObject('resource_pull_requests', record, { onConflict: 'id' });

        return record;
    }

    /**
     * 프로세스 식별 화면이 도출한 프로세스를 병합 요청으로 제안한다.
     *
     * 프로세스 편집기의 "버전 저장 → 병합 요청" 과 같은 모양으로 남겨야 병합함·변경사항·병합이
     * 그대로 동작한다 — 버전은 BPMN 스냅샷을 가진 `0.x`, 브랜치는 `v0.x`, 요청자 이름까지.
     *
     * 새로 발견된 업무라 아직 정의가 없다. 숨김(is_draft) 정의를 만들고 담당자를 소유자로
     * 둔다. 병합함은 소유자를 검토자로 보므로, 담당자가 이 제안을 검토·승인한다(본인도 된다).
     * 이미 승인돼 운영 중인 정의면 정의는 건드리지 않고 새 버전만 올린다.
     * 기준 브랜치가 비어 있으면 '새 프로세스' 제안이다(변경사항은 빈 정의와 비교한다).
     */
    async proposeIdentifiedProcess(p: {
        procDefId: string;
        name: string;
        xml: string;
        definition: any;
        ownerId: string;
        title: string;
        description?: string;
    }): Promise<{ procDefId: string; version: string; pr: any }> {
        if (!p.procDefId || !p.xml) throw new Error('제안할 정의가 없습니다.');
        if (!p.ownerId) throw new Error('이 프로세스의 담당자를 지정해 주세요.');
        const tenantId = window.$tenantName;
        const existing: any = await storage.getObject('proc_def', withTenantMatch({ match: { id: p.procDefId } }));
        const live = !!existing && existing.is_draft !== true;

        const rows: any = await this.getDefinitionVersions(p.procDefId, { orderBy: 'timeStamp', sort: 'desc' });
        const versions: any[] = Array.isArray(rows) ? rows : [];
        const parse = (v: any) => String(v || '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
        const latest = versions
            .map((row) => String(row.version || ''))
            .filter(Boolean)
            .sort((a, b) => {
                const [am, an] = parse(a);
                const [bm, bn] = parse(b);
                return am - bm || an - bn;
            })
            .pop();
        const [major, minor] = latest ? parse(latest) : [0, 0];
        const version = `${major}.${minor + 1}`;
        // 비교 기준은 지금 정식(초안 아님) 버전 — 승인되지 않은 앞 제안(초안)을 기준으로 삼지 않는다
        const base = versions.find((row) => row.is_draft !== true)?.version || null;

        if (live) {
            // 운영 중인 정의는 승인 전까지 그대로 둔다 — 버전만 추가한다.
            // 승인 전 버전이므로 초안(is_draft)으로 둔다 — 엔진은 초안 버전으로 새 인스턴스를 시작하지 않는다.
            await storage.putObject('proc_def_version', {
                arcv_id: `${p.procDefId}_${version}`,
                proc_def_id: p.procDefId,
                version,
                version_tag: 'minor',
                timeStamp: new Date().toISOString(),
                snapshot: p.xml,
                definition: p.definition,
                parent_version: base,
                message: p.title,
                is_draft: true,
                tenant_id: tenantId
            });
        } else {
            await this.putRawDefinition(p.xml, p.procDefId, {
                name: p.name,
                definition: p.definition,
                owner: p.ownerId,
                type: 'bpmn',
                is_draft: true,
                version,
                version_tag: 'minor',
                arcv_id: `${p.procDefId}_${version}`,
                message: p.title,
                version_is_draft: true
            });
        }

        const user: any = await this.getUserInfo();
        const pr = await this.createResourcePrRecord('bpmn', {
            resourceId: p.procDefId,
            branchName: `v${version}`,
            baseBranch: live && base ? `v${base}` : '',
            title: p.title,
            description: p.description || undefined,
            requesterId: user.uid,
            requesterName: user.name || localStorage.getItem('userName') || ''
        });
        return { procDefId: p.procDefId, version, pr };
    }

    /**
     * 식별된 업무의 정식 정의를 바로 저장한다(실행 전환). 한 업무는 정식 정의 하나로 관리하므로,
     * 정의가 이미 있으면(제안·병합이나 앞선 전환으로 생긴 것) 같은 정의의 새 버전이 된다.
     * 병합과 같은 major 버전을 남겨 엔진이 새 인스턴스를 이 버전으로 시작한다.
     */
    async saveIdentifiedDefinition(p: {
        procDefId: string;
        name: string;
        definition: any;
        bpmn?: string | null;
        message?: string;
    }): Promise<{ version: string; created: boolean }> {
        if (!p.procDefId) throw new Error('저장할 정의가 없습니다.');
        const tenantId = window.$tenantName;
        const existing: any = await storage.getObject('proc_def', withTenantMatch({ match: { id: p.procDefId } }));
        const rows: any = await this.getDefinitionVersions(p.procDefId, { orderBy: 'timeStamp', sort: 'desc' });
        const versions: any[] = Array.isArray(rows) ? rows : [];
        const majors = versions.map((r) => parseInt(String(r.version || '').split('.')[0], 10)).filter((n) => Number.isFinite(n));
        const version = `${(majors.length ? Math.max(...majors) : 0) + 1}.0`;
        const latest = versions[0]?.version || null;
        await storage.putObject(
            'proc_def',
            {
                id: p.procDefId,
                name: p.name || existing?.name || p.procDefId,
                definition: p.definition,
                // 이 정의의 그림. 없으면 비워 정의에서 다시 그린다(앞 버전의 BPMN 이 남아 새 정의와 어긋나지 않게)
                bpmn: p.bpmn || null,
                type: 'bpmn',
                isdeleted: false,
                is_draft: false,
                ...(existing?.owner ? {} : { owner: localStorage.getItem('uid') || null }),
                tenant_id: tenantId
            },
            { onConflict: 'id,tenant_id' }
        );
        await storage.putObject('proc_def_version', {
            arcv_id: `${p.procDefId}_${version}`,
            proc_def_id: p.procDefId,
            version,
            version_tag: 'major',
            timeStamp: new Date().toISOString(),
            snapshot: p.bpmn || null,
            definition: p.definition,
            parent_version: latest,
            message: p.message || '실행 전환',
            is_draft: false,
            tenant_id: tenantId
        });
        return { version, created: !existing };
    }

    async getResourcePrRecords(
        resourceType: 'skill' | 'bpmn' | 'dmn',
        resourceId: string,
        status?: string,
        gitUrlPrefix?: string
    ): Promise<any[]> {
        const tenantId = window.$tenantName;
        const match: any = { tenant_id: tenantId, resource_type: resourceType, resource_id: resourceId };
        if (status) match.status = status;
        const result = await storage.list('resource_pull_requests', { match, orderBy: 'created_at' });
        const records: any[] = Array.isArray(result) ? result : [];
        const filteredRecords = gitUrlPrefix ? records.filter((r) => !r.git_pr_url || r.git_pr_url.startsWith(gitUrlPrefix)) : records;

        const requesterIds = [
            ...new Set(
                filteredRecords
                    .filter((record) => !record.requester_name)
                    .map((record) => (Array.isArray(record.requester_id) ? record.requester_id[0] : record.requester_id))
                    .filter(Boolean)
            )
        ];

        if (!requesterIds.length) return filteredRecords;

        const requesterNames = new Map<string, string>();
        await Promise.all(
            requesterIds.map(async (requesterId: string) => {
                try {
                    const user: any = await storage.getObject('users', {
                        match: { id: requesterId, tenant_id: tenantId }
                    });
                    const name = user?.username || user?.name || user?.email;
                    if (name) requesterNames.set(requesterId, name);
                } catch (error) {
                    console.warn(`[ProcessGPTBackend] 요청자 이름 조회 실패 (${requesterId}):`, error);
                }
            })
        );

        return filteredRecords.map((record) => {
            if (record.requester_name) return record;
            const requesterId = Array.isArray(record.requester_id) ? record.requester_id[0] : record.requester_id;
            const requesterName = requesterNames.get(requesterId);
            return requesterName ? { ...record, requester_name: requesterName } : record;
        });
    }

    /**
     * 로그인 사용자와 관련된 병합 요청을 리소스 타입을 가리지 않고 한 번에 모은다.
     * 리소스마다 이력 화면을 찾아다니지 않고 밀린 검토를 한 화면에서 처리하기 위한 목록이라,
     * 목록 단계에서 이미 소유자(= 검토 담당자)·리소스 표시 이름·요청자 이름까지 채워 돌려준다.
     * 조회는 레코드 수와 무관하게 리소스 타입별로 한 번씩만 나간다.
     */
    async getResourcePrInbox(userId?: string): Promise<any[]> {
        const tenantId = window.$tenantName;
        const rows = await storage.list('resource_pull_requests', {
            match: { tenant_id: tenantId },
            orderBy: 'updated_at',
            sort: 'desc'
        });
        const records: any[] = Array.isArray(rows) ? rows : [];
        if (!records.length) return [];

        let currentUserId: string | null = userId || null;
        if (!currentUserId) {
            try {
                const user: any = await this.getUserInfo();
                currentUserId = user?.uid || null;
            } catch {
                currentUserId = null;
            }
        }

        const skillIds = [
            ...new Set(
                records
                    .filter((r) => r.resource_type === 'skill')
                    .map((r) => r.resource_id)
                    .filter(Boolean)
            )
        ];
        const defIds = [
            ...new Set(
                records
                    .filter((r) => r.resource_type !== 'skill')
                    .map((r) => r.resource_id)
                    .filter(Boolean)
            )
        ];

        const [skillOwnerRows, defRows] = await Promise.all([
            skillIds.length ? this.getTenantSkillOwners(tenantId).catch(() => []) : Promise.resolve([]),
            defIds.length
                ? storage
                    .list('proc_def', {
                        match: { tenant_id: tenantId },
                        inArray: { column: 'id', values: defIds },
                        key: 'id,name,owner'
                    })
                    .catch(() => [])
                : Promise.resolve([])
        ]);

        const skillOwnerById = new Map<string, string | null>(
            (skillOwnerRows as any[]).map((row: any) => [row.skill_name, row.owner_id ?? null])
        );
        const defById = new Map<string, any>((Array.isArray(defRows) ? defRows : []).map((row: any) => [row.id, row]));

        const ownerIdOf = (record: any): string | null => {
            if (record.resource_type === 'skill') return skillOwnerById.get(record.resource_id) ?? null;
            return defById.get(record.resource_id)?.owner ?? null;
        };
        const requesterIdsOf = (record: any): string[] => {
            const ids = Array.isArray(record.requester_id) ? record.requester_id : record.requester_id ? [record.requester_id] : [];
            return ids.filter(Boolean);
        };

        // 요청자·소유자·리뷰어 이름을 한 번의 조회로 채운다. (목록마다 사용자 조회를 반복하면 카드 수만큼 왕복이 생긴다)
        const personIds = [
            ...new Set(
                records
                    .flatMap((record) => [...requesterIdsOf(record), ownerIdOf(record), record.reviewer_id])
                    .filter((id): id is string => !!id)
            )
        ];
        const userRows = personIds.length
            ? await storage
                .list('users', {
                    match: { tenant_id: tenantId },
                    inArray: { column: 'id', values: personIds },
                    key: 'id,username,email,profile'
                })
                .catch(() => [])
            : [];
        const userById = new Map<string, any>((Array.isArray(userRows) ? userRows : []).map((row: any) => [row.id, row]));
        const displayName = (id: string | null): string => {
            if (!id) return '';
            const user = userById.get(id);
            return user?.username || user?.email || '';
        };

        return records.map((record) => {
            const ownerId = ownerIdOf(record);
            const requesterIds = requesterIdsOf(record);
            const primaryRequesterId = requesterIds[0] || null;
            const requester = primaryRequesterId ? userById.get(primaryRequesterId) : null;
            const profile = requester?.profile;
            return {
                ...record,
                resource_name:
                    record.resource_type === 'skill' ? record.resource_id : defById.get(record.resource_id)?.name || record.resource_id,
                requester_name: formatRequesterName(record.requester_name) || displayName(primaryRequesterId),
                requester_profile: profile && !String(profile).includes('defaultUser') ? profile : null,
                owner_id: ownerId,
                owner_name: displayName(ownerId),
                is_requester: !!currentUserId && requesterIds.includes(currentUserId),
                is_reviewer: !!currentUserId && (ownerId === currentUserId || record.reviewer_id === currentUserId),
                // 소유자가 지정되지 않은 리소스는 아무도 검토할 수 없게 되면 요청이 영영 묶이므로,
                // 리소스 화면과 같은 규칙으로 누구나 검토할 수 있게 둔다.
                can_review: !ownerId || ownerId === currentUserId
            };
        });
    }

    /** 여러 PR 의 리뷰 이력을 한 번에 읽어 pr_id 별로 묶어 준다. */
    async getResourcePrReviewsByPrIds(prIds: string[]): Promise<Record<string, any[]>> {
        if (!prIds.length) return {};
        const rows = await storage.list('resource_pr_reviews', {
            inArray: { column: 'pr_id', values: prIds },
            orderBy: 'created_at'
        });
        const grouped: Record<string, any[]> = {};
        for (const row of Array.isArray(rows) ? rows : []) {
            (grouped[row.pr_id] ||= []).push(row);
        }
        return grouped;
    }

    async updateResourcePrStatus(pr: any, status: string, fields: { reviewerId?: string; mergedAt?: string } = {}): Promise<void> {
        const update: any = {
            id: pr.id,
            tenant_id: window.$tenantName,
            resource_type: pr.resource_type,
            resource_id: pr.resource_id,
            branch_name: pr.branch_name,
            // 빈 기준은 '새 프로세스' 제안이라는 표시다(프로세스 식별). 'main' 으로 채우면 승인 뒤
            // 변경사항이 빈 정의 대신 초안 자신과 비교돼 아무것도 바뀌지 않은 것처럼 보인다.
            base_branch: pr.base_branch ?? 'main',
            title: pr.title,
            requester_id: pr.requester_id,
            status
        };
        if (fields.reviewerId) update.reviewer_id = fields.reviewerId;
        if (fields.mergedAt) update.merged_at = fields.mergedAt;
        await storage.putObject('resource_pull_requests', update, { onConflict: 'id' });

        const statusLabel: Record<string, string> = {
            APPROVED: '[PR 승인]',
            MERGED: '[PR 병합]',
            CHANGES_REQUESTED: '[수정 요청]'
        };
        const requesterIds: string[] = Array.isArray(pr.requester_id) ? pr.requester_id : pr.requester_id ? [pr.requester_id] : [];
        if (statusLabel[status] && requesterIds.length) {
            await Promise.all(
                requesterIds.map((requesterId) =>
                    this.sendNotification({
                        userId: requesterId,
                        type: 'merge_request',
                        title: `${statusLabel[status]} ${pr.title}`,
                        description: `${pr.resource_type} PR`,
                        url: this.getResourcePrUrl(pr.resource_type, pr.resource_id),
                        fromUserId: localStorage.getItem('email') || undefined
                    })
                )
            );
        }
    }

    async addResourcePrReview(
        prId: string,
        action: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENT',
        comment: string,
        reviewerId: string,
        reviewerName?: string
    ): Promise<any> {
        const tenantId = window.$tenantName;
        const record = {
            id: this.uuid(),
            pr_id: prId,
            tenant_id: tenantId,
            reviewer_id: reviewerId,
            reviewer_name: reviewerName || null,
            action,
            comment: comment || null
        };
        await storage.putObject('resource_pr_reviews', record, { onConflict: 'id' });
        return record;
    }

    async getResourcePrReviews(prId: string): Promise<any[]> {
        const result = await storage.list('resource_pr_reviews', {
            match: { pr_id: prId },
            orderBy: 'created_at'
        });
        return Array.isArray(result) ? result : [];
    }

    async deleteSkillFile(skillName: string, fileName: string, commitMessage = 'chore: delete skill file', branch = 'main') {
        try {
            const url = `/process-gpt-deepagents/skills/${encodeURIComponent(skillName)}/files/${encodeURIComponent(fileName)}`;
            const data: any = {
                tenant_id: window.$tenantName,
                message: commitMessage,
                branch: branch
            };
            if (localStorage.getItem('userName') && localStorage.getItem('email')) {
                data.author_name = localStorage.getItem('userName');
                data.author_email = localStorage.getItem('email');
            }
            const response = await deepagentsApi.delete(url, { data });
            if (response.status === 200) {
                return response.data;
            } else {
                throw new Error(response.data.message);
            }
        } catch (error) {
            throw new Error(error.detail);
        }
    }

    async claimWorkItem(taskId: string, data: any) {
        throw new Error('Method not implemented.');
    }
    // ============================================
    // Task Catalog API
    // ============================================

    async getTaskSystems() {
        const storage = StorageBaseFactory.getStorage();
        const options = {
            match: { tenant_id: window.$tenantName },
            orderBy: 'name'
        };
        const result = await storage.list('task_systems', options);
        return result || [];
    }

    async saveTaskSystem(system: any) {
        const storage = StorageBaseFactory.getStorage();
        const data = {
            ...system,
            id: system.id || this.uuid(),
            tenant_id: window.$tenantName
        };
        await storage.putObject('task_systems', data, {
            onConflict: 'id'
        });
        return data;
    }

    async deleteTaskSystem(id: string) {
        const storage = StorageBaseFactory.getStorage();
        await storage.delete('task_systems', {
            match: { id: id }
        });
    }

    // ── 목록 관리 (option_list) — 속성 스키마 select 소스 'list' 참조 대상 ──

    async getOptionLists() {
        const storage = StorageBaseFactory.getStorage();
        const result = await storage.list('option_list', {
            match: { tenant_id: window.$tenantName },
            orderBy: 'name'
        });
        return result || [];
    }

    async saveOptionList(list: any) {
        const storage = StorageBaseFactory.getStorage();
        const data = {
            ...list,
            id: list.id || this.uuid(),
            tenant_id: window.$tenantName,
            updated_at: new Date().toISOString()
        };
        await storage.putObject('option_list', data, {
            onConflict: 'id'
        });
        return data;
    }

    async deleteOptionList(id: string) {
        const storage = StorageBaseFactory.getStorage();
        await storage.delete('option_list', {
            match: { id: id }
        });
    }

    // ── 용어 정의 사전 (glossary_terms) — 프로세스별 용어 정의 + 통합 사전 ──

    async getGlossaryTerms(options?: { procDefId?: string }) {
        const storage = StorageBaseFactory.getStorage();
        const queryOptions: any = {
            match: { tenant_id: window.$tenantName },
            orderBy: 'term'
        };
        if (options?.procDefId) {
            queryOptions.match.proc_def_id = options.procDefId;
            queryOptions.orderBy = 'display_order';
        }
        const result = await storage.list('glossary_terms', queryOptions);
        return result || [];
    }

    async saveGlossaryTerm(term: any) {
        const storage = StorageBaseFactory.getStorage();
        const data = {
            ...term,
            id: term.id || this.uuid(),
            tenant_id: window.$tenantName,
            updated_at: new Date().toISOString()
        };
        if (!term.id) {
            data.created_at = new Date().toISOString();
        }
        await storage.putObject('glossary_terms', data, {
            onConflict: 'id'
        });
        return data;
    }

    async deleteGlossaryTerm(id: string) {
        const storage = StorageBaseFactory.getStorage();
        await storage.delete('glossary_terms', {
            match: { id: id }
        });
    }

    async getTaskCatalogList(options?: any) {
        const storage = StorageBaseFactory.getStorage();
        const queryOptions: any = {
            match: { tenant_id: window.$tenantName },
            orderBy: 'display_name'
        };
        if (options?.taskType) {
            queryOptions.match.task_type = options.taskType;
        }
        if (options?.systemName) {
            queryOptions.match.system_name = options.systemName;
        }
        if (options?.search) {
            // StorageBaseSupabase.list 는 like 를 {key, value} 형태로 읽는다
            queryOptions.like = { key: 'display_name', value: `%${options.search}%` };
        }
        const result = await storage.list('task_catalog', queryOptions);
        return result || [];
    }

    async getTaskCatalog(id: string) {
        const storage = StorageBaseFactory.getStorage();
        const result = await storage.getObject('task_catalog', {
            match: { id: id }
        });
        return result;
    }

    async saveTaskCatalog(item: any) {
        const storage = StorageBaseFactory.getStorage();
        const systemName = item.system_name || item.systemName;
        // 시스템은 구형 카탈로그 구조 — 없으면 이름만으로 표시명을 만든다
        const displayName = systemName ? `${item.name} [${systemName}]` : item.display_name || item.name;
        const data = {
            ...item,
            id: item.id || this.uuid(),
            system_name: systemName,
            display_name: displayName,
            tenant_id: window.$tenantName,
            updated_at: new Date().toISOString()
        };
        // Remove the camelCase version if present
        delete data.systemName;
        if (!item.id) {
            data.created_at = new Date().toISOString();
        }
        await storage.putObject('task_catalog', data, {
            onConflict: 'id'
        });
        return data;
    }

    async deleteTaskCatalog(id: string) {
        const storage = StorageBaseFactory.getStorage();
        await storage.delete('task_catalog', {
            match: { id: id }
        });
    }

    async getPropertySchemas(taskType?: string, appliesTo?: string) {
        const storage = StorageBaseFactory.getStorage();
        const queryOptions: any = {
            match: { tenant_id: window.$tenantName },
            orderBy: 'display_order'
        };
        if (taskType) {
            queryOptions.match.task_type = taskType;
        }
        let result = await storage.list('task_property_schema', queryOptions);
        result = result || [];
        if (appliesTo && appliesTo !== 'all') {
            result = result.filter((s: any) => s.applies_to === appliesTo || s.applies_to === 'both');
        }
        return result;
    }

    async savePropertySchema(schema: any) {
        const storage = StorageBaseFactory.getStorage();
        const data = {
            ...schema,
            id: schema.id || this.uuid(),
            tenant_id: window.$tenantName
        };
        await storage.putObject('task_property_schema', data, {
            onConflict: 'id'
        });
        return data;
    }

    async deletePropertySchema(id: string) {
        const storage = StorageBaseFactory.getStorage();
        await storage.delete('task_property_schema', {
            match: { id: id }
        });
    }

    async getPaletteSettings() {
        const storage = StorageBaseFactory.getStorage();
        const result = await storage.getObject('configuration', {
            match: { key: 'palette_settings', tenant_id: window.$tenantName }
        });
        if (result && result.value) {
            return result.value;
        }
        // Default settings
        return {
            visibleTaskTypes: ['bpmn:ManualTask', 'bpmn:ServiceTask']
        };
    }

    async savePaletteSettings(settings: any) {
        const storage = StorageBaseFactory.getStorage();
        const existingId = await storage.getString('configuration', {
            match: { key: 'palette_settings', tenant_id: window.$tenantName },
            column: 'uuid'
        });
        const data = {
            uuid: existingId || this.uuid(),
            key: 'palette_settings',
            value: settings,
            tenant_id: window.$tenantName
        };
        await storage.putObject('configuration', data, {
            onConflict: 'uuid'
        });
        return settings;
    }

    // ============================================
    // Palette Task Types API
    // ============================================

    async getPaletteTaskTypes() {
        const storage = StorageBaseFactory.getStorage();
        const options = {
            match: { tenant_id: window.$tenantName },
            orderBy: 'display_order'
        };
        const result = await storage.list('palette_task_types', options);
        return result || [];
    }

    async updatePaletteTaskType(id: string, isEnabled: boolean) {
        const { data, error } = await window.$supabase.from('palette_task_types').update({ is_enabled: isEnabled }).eq('id', id).select();

        if (error) {
            throw new Error(error.message);
        }
        return data?.[0] || { id, is_enabled: isEnabled };
    }

    // ============================================
    // Task Execution Properties API (분석용)
    // ============================================

    /**
     * Task 완료 시 상태 업데이트
     */
    async updateTaskExecutionCompletion(params: {
        procInstId: string;
        activityId: string;
        status: 'COMPLETED' | 'CANCELLED' | 'FAILED';
    }): Promise<any> {
        const storage = StorageBaseFactory.getStorage();

        // 기존 STARTED 상태 레코드 찾기
        const existingRecord = await storage.getObject('task_execution_properties', {
            match: {
                proc_inst_id: params.procInstId,
                activity_id: params.activityId,
                execution_status: 'STARTED',
                tenant_id: window.$tenantName
            }
        });

        if (existingRecord && existingRecord.id) {
            const completedAt = new Date().toISOString();
            const startedAt = new Date(existingRecord.started_at);
            const durationMs = new Date(completedAt).getTime() - startedAt.getTime();
            const durationSeconds = Math.floor(durationMs / 1000);

            await storage.putObject(
                'task_execution_properties',
                {
                    id: existingRecord.id,
                    execution_status: params.status,
                    completed_at: completedAt,
                    actual_duration: `${durationSeconds} seconds`
                },
                { onConflict: 'id' }
            );

            return { ...existingRecord, execution_status: params.status, completed_at: completedAt };
        }
        return null;
    }

    /**
     * Task 실행 속성 목록 조회 (분석용)
     */
    async getTaskExecutionProperties(options?: {
        procDefId?: string;
        systemName?: string;
        agentMode?: string;
        dateFrom?: string;
        dateTo?: string;
        limit?: number;
    }): Promise<any[]> {
        const storage = StorageBaseFactory.getStorage();
        const queryOptions: any = {
            match: { tenant_id: window.$tenantName },
            orderBy: 'started_at',
            sort: 'desc'
        };

        if (options?.procDefId) queryOptions.match.proc_def_id = options.procDefId;
        if (options?.systemName) queryOptions.match.system_name = options.systemName;
        if (options?.agentMode) queryOptions.match.agent_mode = options.agentMode;
        if (options?.limit) queryOptions.size = options.limit;

        const result = await storage.list('task_execution_properties', queryOptions);
        return result || [];
    }

    // ============================================
    // Task Execution Properties API (분석용)
    // ============================================

    /**
     * Task 실행 시작 시 속성 저장
     */
    async saveTaskExecutionProperties(params: {
        procDefId: string;
        procInstId: string;
        activityId: string;
        activityName?: string;
        todoId?: string;
        properties: any;
        executorEmail?: string;
    }): Promise<any> {
        const storage = StorageBaseFactory.getStorage();
        const props = params.properties || {};

        const data = {
            id: this.uuid(),
            tenant_id: window.$tenantName,
            proc_def_id: params.procDefId,
            proc_inst_id: params.procInstId,
            activity_id: params.activityId,
            activity_name: params.activityName,
            todo_id: params.todoId,

            // Task 속성
            role: props.role,
            duration: props.duration,
            instruction: props.instruction,
            description: props.description,
            checkpoints: props.checkpoints,

            // AI/Agent 속성
            agent_id: props.agent,
            agent_mode: props.agentMode !== 'none' ? props.agentMode : null,
            orchestration: props.orchestration,
            tool: props.tool,

            // 시스템 정보
            system_name: props.systemName,
            menu_name: props.menuName,

            // JSONB 데이터
            input_data: props.inputData || [],
            custom_properties: props.customProperties || [],

            // 실행 정보
            execution_status: 'STARTED',
            executor_email: params.executorEmail || localStorage.getItem('email')
        };

        await storage.putObject('task_execution_properties', data);
        return data;
    }

    // ============================================
    // FTE Heatmap API
    // ============================================

    /**
     * Activity별 FTE 설정 조회
     */
    async getActivityConfig(procDefId: string): Promise<any[]> {
        const storage = StorageBaseFactory.getStorage();
        try {
            const result = await storage.list('activity_config', {
                match: {
                    tenant_id: window.$tenantName,
                    proc_def_id: procDefId
                }
            });
            return result || [];
        } catch (e) {
            console.error('[ProcessGPTBackend] getActivityConfig error:', e);
            return [];
        }
    }

    /**
     * Activity FTE 설정 저장/업데이트
     */
    async saveActivityConfig(config: {
        procDefId: string;
        activityId: string;
        activityName?: string;
        standardMinutes: number;
        roleName?: string;
        complexityFactor?: number;
    }): Promise<any> {
        const storage = StorageBaseFactory.getStorage();
        const data = {
            tenant_id: window.$tenantName,
            proc_def_id: config.procDefId,
            activity_id: config.activityId,
            activity_name: config.activityName || config.activityId,
            standard_minutes: config.standardMinutes,
            role_name: config.roleName || 'Default',
            complexity_factor: config.complexityFactor || 1.0
        };

        try {
            // Upsert using putObject
            return await storage.putObject('activity_config', data);
        } catch (e) {
            console.error('[ProcessGPTBackend] saveActivityConfig error:', e);
            throw e;
        }
    }

    /**
     * Activity FTE 설정 일괄 저장
     */
    async saveActivityConfigBatch(
        procDefId: string,
        configs: Array<{
            activityId: string;
            activityName?: string;
            standardMinutes: number;
            roleName?: string;
        }>
    ): Promise<void> {
        for (const config of configs) {
            await this.saveActivityConfig({
                procDefId,
                ...config
            });
        }
    }

    /**
     * Role별 FTE 용량 조회
     */
    async getFteCapacity(): Promise<any[]> {
        const storage = StorageBaseFactory.getStorage();
        try {
            const result = await storage.list('fte_capacity', {
                match: { tenant_id: window.$tenantName }
            });
            return result || [];
        } catch (e) {
            console.error('[ProcessGPTBackend] getFteCapacity error:', e);
            return [];
        }
    }

    /**
     * Role FTE 용량 저장/업데이트
     */
    async saveFteCapacity(capacity: {
        roleName: string;
        availableFte: number;
        hoursPerDay?: number;
        workingDaysPerMonth?: number;
    }): Promise<any> {
        const storage = StorageBaseFactory.getStorage();
        const data = {
            tenant_id: window.$tenantName,
            role_name: capacity.roleName,
            available_fte: capacity.availableFte,
            hours_per_day: capacity.hoursPerDay || 8.0,
            working_days_per_month: capacity.workingDaysPerMonth || 20
        };

        try {
            // Upsert using putObject
            return await storage.putObject('fte_capacity', data);
        } catch (e) {
            console.error('[ProcessGPTBackend] saveFteCapacity error:', e);
            throw e;
        }
    }

    /**
     * Role FTE 용량 삭제
     */
    async deleteFteCapacity(roleName: string): Promise<void> {
        const storage = StorageBaseFactory.getStorage();
        try {
            const existing = await storage.list('fte_capacity', {
                match: {
                    tenant_id: window.$tenantName,
                    role_name: roleName
                }
            });

            if (existing && existing.length > 0) {
                await storage.delete('fte_capacity', existing[0].id);
            }
        } catch (e) {
            console.error('[ProcessGPTBackend] deleteFteCapacity error:', e);
            throw e;
        }
    }

    /**
     * FTE 스냅샷 저장 (일별 집계)
     */
    async saveFteSnapshot(snapshot: {
        procDefId: string;
        activityId: string;
        snapshotDate: string;
        instanceCount: number;
        totalWorkMinutes: number;
        workloadFte: number;
        peakConcurrent: number;
        peakFte: number;
        loadRatio: number;
    }): Promise<any> {
        const storage = StorageBaseFactory.getStorage();
        const data = {
            tenant_id: window.$tenantName,
            proc_def_id: snapshot.procDefId,
            activity_id: snapshot.activityId,
            snapshot_date: snapshot.snapshotDate,
            instance_count: snapshot.instanceCount,
            total_work_minutes: snapshot.totalWorkMinutes,
            workload_fte: snapshot.workloadFte,
            peak_concurrent: snapshot.peakConcurrent,
            peak_fte: snapshot.peakFte,
            load_ratio: snapshot.loadRatio
        };

        try {
            // Upsert using putObject
            return await storage.putObject('fte_snapshot', data);
        } catch (e) {
            console.error('[ProcessGPTBackend] saveFteSnapshot error:', e);
            throw e;
        }
    }

    /**
     * FTE 스냅샷 조회
     */
    async getFteSnapshots(options: { procDefId: string; dateFrom?: string; dateTo?: string }): Promise<any[]> {
        const storage = StorageBaseFactory.getStorage();
        try {
            const result = await storage.list('fte_snapshot', {
                match: {
                    tenant_id: window.$tenantName,
                    proc_def_id: options.procDefId
                },
                orderBy: 'snapshot_date',
                sort: 'desc'
            });
            return result || [];
        } catch (e) {
            console.error('[ProcessGPTBackend] getFteSnapshots error:', e);
            return [];
        }
    }

    // =====================================================
    // 노드 단위 댓글 API
    // =====================================================

    /**
     * 프로세스 정의의 특정 요소에 대한 댓글 목록 조회
     */
    async getElementComments(procDefId: string, elementId?: string): Promise<any[]> {
        const supabase = window.$supabase;
        if (!supabase) return [];

        try {
            let query = supabase
                .from('proc_def_comments')
                .select('*')
                .eq('proc_def_id', procDefId)
                .eq('tenant_id', window.$tenantName)
                .order('created_at', { ascending: true });

            if (elementId) {
                query = query.eq('element_id', elementId);
            }

            const { data, error } = await query;
            if (error) throw error;
            return data || [];
        } catch (e) {
            console.error('[ProcessGPTBackend] getElementComments error:', e);
            return [];
        }
    }

    /**
     * 프로세스 정의의 모든 요소에 대한 댓글 개수 조회
     */
    async getElementCommentCounts(procDefId: string): Promise<Record<string, { total: number; unresolved: number }>> {
        const supabase = window.$supabase;
        if (!supabase) return {};

        try {
            const { data, error } = await supabase.from('proc_def_element_comment_counts').select('*').eq('proc_def_id', procDefId);

            if (error) throw error;

            const result: Record<string, { total: number; unresolved: number }> = {};
            (data || []).forEach((item: any) => {
                result[item.element_id] = {
                    total: item.total_count || 0,
                    unresolved: item.unresolved_count || 0
                };
            });
            return result;
        } catch (e: any) {
            const isMissingView =
                e?.code === 'PGRST205' || (typeof e?.message === 'string' && e.message.includes('proc_def_element_comment_counts'));

            if (isMissingView) {
                if (!this.hasWarnedMissingElementCommentCountView) {
                    console.warn('[ProcessGPTBackend] proc_def_element_comment_counts 뷰/테이블이 없어 댓글 카운트 조회를 건너뜁니다.');
                    this.hasWarnedMissingElementCommentCountView = true;
                }
                return {};
            }

            console.error('[ProcessGPTBackend] getElementCommentCounts error:', e);
            return {};
        }
    }

    /**
     * 댓글 추가
     */
    async addElementComment(comment: {
        procDefId: string;
        elementId: string;
        elementType?: string;
        elementName?: string;
        content: string;
        parentCommentId?: string;
    }): Promise<any> {
        const supabase = window.$supabase;
        if (!supabase) throw new Error('Supabase not initialized');

        const user = window.$user || {};
        const data = {
            proc_def_id: comment.procDefId,
            element_id: comment.elementId,
            element_type: comment.elementType || null,
            element_name: comment.elementName || null,
            author_id: user.id || 'anonymous',
            author_name: user.name || user.email || 'Anonymous',
            content: comment.content,
            parent_comment_id: comment.parentCommentId || null,
            tenant_id: window.$tenantName
        };

        try {
            const { data: result, error } = await supabase.from('proc_def_comments').insert(data).select().single();

            if (error) throw error;
            return result;
        } catch (e) {
            console.error('[ProcessGPTBackend] addElementComment error:', e);
            throw e;
        }
    }

    /**
     * 댓글 수정
     */
    async updateElementComment(commentId: string, content: string): Promise<any> {
        const supabase = window.$supabase;
        if (!supabase) throw new Error('Supabase not initialized');

        try {
            const { data, error } = await supabase.from('proc_def_comments').update({ content }).eq('id', commentId).select().single();

            if (error) throw error;
            return data;
        } catch (e) {
            console.error('[ProcessGPTBackend] updateElementComment error:', e);
            throw e;
        }
    }

    /**
     * 댓글 삭제
     */
    async deleteElementComment(commentId: string): Promise<void> {
        const supabase = window.$supabase;
        if (!supabase) throw new Error('Supabase not initialized');

        try {
            const { error } = await supabase.from('proc_def_comments').delete().eq('id', commentId);

            if (error) throw error;
        } catch (e) {
            console.error('[ProcessGPTBackend] deleteElementComment error:', e);
            throw e;
        }
    }

    /**
     * 댓글 해결 처리
     */
    async resolveElementComment(commentId: string, resolved = true, resolveActionText?: string): Promise<any> {
        const supabase = window.$supabase;
        if (!supabase) throw new Error('Supabase not initialized');

        const user = window.$user || {};
        const updateData: any = {
            is_resolved: resolved
        };

        if (resolved) {
            updateData.resolved_by = user.name || user.email || 'Unknown';
            updateData.resolved_at = new Date().toISOString();
            if (resolveActionText) updateData.resolve_action_text = resolveActionText;
        } else {
            updateData.resolved_by = null;
            updateData.resolved_at = null;
            updateData.resolve_action_text = null;
        }

        try {
            const { data, error } = await supabase.from('proc_def_comments').update(updateData).eq('id', commentId).select().single();

            if (error) throw error;
            return data;
        } catch (e) {
            console.error('[ProcessGPTBackend] resolveElementComment error:', e);
            throw e;
        }
    }

    // =====================================================
    // 프로세스 승인 워크플로우 API
    // =====================================================

    /** 승인 row에 프로세스 담당 역할을 결합해 상세 화면과 목록의 권한 판정을 동일하게 한다. */
    private async _withProcessReviewOwners(state: any): Promise<any> {
        if (!state?.proc_def_id) return state;
        const supabase = window.$supabase;
        if (!supabase) return state;

        try {
            const { data: procDef, error } = await supabase
                .from('proc_def')
                .select('owner, definition')
                .eq('id', state.proc_def_id)
                .eq('tenant_id', state.tenant_id || window.$tenantName)
                .maybeSingle();
            if (error) throw error;

            const owners = procDef?.definition?.meta?.owners || {};
            const primaryOwner = owners.primaryOwner || procDef?.owner || null;
            return {
                ...state,
                owner: procDef?.owner || primaryOwner,
                pi_owners: primaryOwner ? [primaryOwner] : [],
                hq_owners: Array.isArray(owners.hqOwners) ? owners.hqOwners : [],
                field_owners: Array.isArray(owners.fieldOwners) ? owners.fieldOwners : [],
                master_owner: owners.masterOwner || null
            };
        } catch (error) {
            console.warn('[ProcessGPTBackend] Failed to resolve process review owners:', error);
            return state;
        }
    }

    /**
     * 프로세스 정의의 최신 승인 상태 조회
     */
    async getApprovalState(procDefId: string): Promise<any> {
        const supabase = window.$supabase;
        if (!supabase) return null;

        try {
            const { data, error } = await supabase
                .from('proc_def_approval_state')
                .select('*')
                .eq('proc_def_id', procDefId)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (error) throw error;
            return this._withProcessReviewOwners(data);
        } catch (e) {
            console.error('[ProcessGPTBackend] getApprovalState error:', e);
            return null;
        }
    }

    /**
     * 특정 리뷰 건 조회 (review_id로)
     */
    async getApprovalStateById(reviewId: string): Promise<any> {
        const supabase = window.$supabase;
        if (!supabase) return null;

        try {
            const { data, error } = await supabase.from('proc_def_approval_state').select('*').eq('id', reviewId).maybeSingle();

            if (error) throw error;
            return this._withProcessReviewOwners(data);
        } catch (e) {
            console.error('[ProcessGPTBackend] getApprovalStateById error:', e);
            return null;
        }
    }

    /**
     * 검토 요청 (draft → in_review) - 새 리뷰 건 생성 + HQ/Field 병렬 승인 시작
     * 기존 진행 중인 리뷰가 있으면 자동 취소 후 새로 생성
     */
    async submitForReview(
        procDefId: string,
        comment?: string,
        version?: string,
        reviewers?: {
            hq?: { id: string; name: string };
            field?: { id: string; name: string };
        }
    ): Promise<any> {
        // 기존 활성 리뷰 모두 일괄 취소
        const supabase = window.$supabase;
        if (supabase) {
            try {
                await supabase
                    .from('proc_def_approval_state')
                    .update({
                        state: 'cancelled',
                        reject_comment: 'Cancelled: new review submitted',
                        updated_at: new Date().toISOString()
                    })
                    .eq('proc_def_id', procDefId)
                    .eq('tenant_id', window.$tenantName)
                    .not('state', 'in', '("draft","published","rejected","cancelled","archived")');
            } catch (e) {
                console.warn('[ProcessGPTBackend] Failed to cancel existing reviews:', e);
            }
        }
        return this._changeApprovalState(procDefId, 'submit', 'in_review', comment, { version, reviewers });
    }

    /**
     * 본사(HQ) 승인 - 병렬 승인 중 하나
     * HQ + Field 모두 승인 시 자동으로 public_feedback 진입
     */
    async approveHQ(reviewId: string, comment?: string): Promise<any> {
        return this._changeApprovalState(reviewId, 'approve_hq', 'in_review', comment);
    }

    /**
     * 현업(Field) 승인 - 병렬 승인 중 하나
     * HQ + Field 모두 승인 시 자동으로 public_feedback 진입
     */
    async approveField(reviewId: string, comment?: string): Promise<any> {
        return this._changeApprovalState(reviewId, 'approve_field', 'in_review', comment);
    }

    /**
     * 본사(HQ) 반려 - 병렬 검토 중 반려
     */
    async rejectHQ(reviewId: string, comment: string): Promise<any> {
        return this._changeApprovalState(reviewId, 'reject_hq', 'rejected', comment);
    }

    /**
     * 현업(Field) 반려 - 병렬 검토 중 반려
     */
    async rejectField(reviewId: string, comment: string): Promise<any> {
        return this._changeApprovalState(reviewId, 'reject_field', 'rejected', comment);
    }

    /**
     * 최종 배포 (final_edit → published)
     * 미해결 피드백이 0건이어야만 실행 가능
     */
    async publishDefinition(reviewId: string, comment?: string): Promise<any> {
        // 미해결 피드백 검증
        const supabase = window.$supabase;
        if (supabase) {
            const state = await this.getApprovalStateById(reviewId);
            if (state) {
                const { data: unresolvedComments } = await supabase
                    .from('proc_def_comments')
                    .select('id', { count: 'exact', head: true })
                    .eq('proc_def_id', state.proc_def_id)
                    .eq('tenant_id', window.$tenantName)
                    .eq('is_resolved', false)
                    .is('parent_comment_id', null);
                if (unresolvedComments && (unresolvedComments as any).length > 0) {
                    throw new Error('미해결 피드백이 존재합니다. 모든 피드백을 해결한 후 배포할 수 있습니다.');
                }
            }
        }
        return this._changeApprovalState(reviewId, 'publish', 'published', comment);
    }

    /**
     * 공람 조기 종료 (public_feedback → final_edit)
     */
    async endPublicFeedback(reviewId: string, comment?: string): Promise<any> {
        return this._changeApprovalState(reviewId, 'end_public_feedback', 'final_edit', comment);
    }

    /**
     * 반려 (어느 상태에서든 → rejected)
     */
    async rejectDefinition(procDefIdOrReviewId: string, comment: string): Promise<any> {
        return this._changeApprovalState(procDefIdOrReviewId, 'reject', 'rejected', comment);
    }

    /**
     * 재작성 (rejected → draft)
     */
    async reopenDefinition(procDefIdOrReviewId: string, comment?: string): Promise<any> {
        return this._changeApprovalState(procDefIdOrReviewId, 'reopen', 'draft', comment);
    }

    /**
     * 승인 취소 (진행 중인 리뷰 → cancelled)
     */
    async cancelApproval(procDefIdOrReviewId: string, comment?: string): Promise<any> {
        return this._changeApprovalState(procDefIdOrReviewId, 'cancel', 'cancelled', comment);
    }

    /**
     * 현장 개선 요청 (Published 모델에 대한 수정 요청)
     */
    async requestReopen(procDefId: string, reason: string): Promise<any> {
        return this._changeApprovalState(procDefId, 'request_reopen', 'reopen_requested', reason);
    }

    /**
     * 개선 요청 승인 (Master) → 자동으로 v(N+1).0 Draft 생성
     */
    async approveReopen(reviewId: string, comment?: string): Promise<any> {
        const result = await this._changeApprovalState(reviewId, 'approve_reopen', 'draft', comment);

        // 새 Draft 리뷰 자동 생성 (v(N+1).0)
        if (result) {
            const supabase = window.$supabase;
            if (supabase) {
                const currentMajor = result.major_version || 1;
                const newVersion = `v${currentMajor + 1}.0`;

                const { data: newDraft } = await supabase
                    .from('proc_def_approval_state')
                    .insert({
                        proc_def_id: result.proc_def_id,
                        state: 'draft',
                        major_version: currentMajor + 1,
                        minor_version: 0,
                        version_label: newVersion,
                        root_cause_review_id: result.id,
                        submitted_by: result.reopen_requested_by,
                        tenant_id: result.tenant_id,
                        created_at: new Date().toISOString(),
                        updated_at: new Date().toISOString()
                    })
                    .select()
                    .single();

                return newDraft || result;
            }
        }
        return result;
    }

    /**
     * 개선 요청 반려 (Master) → 현행 유지 (published 상태로 복원)
     */
    async rejectReopen(reviewId: string, comment?: string): Promise<any> {
        return this._changeApprovalState(reviewId, 'reject_reopen', 'published', comment);
    }

    /**
     * 승인 Reset: 모델 수정 발생 시 기존 병렬 승인 내역 초기화
     */
    async resetApprovals(reviewId: string): Promise<any> {
        const supabase = window.$supabase;
        if (!supabase) return null;

        try {
            const { data, error } = await supabase
                .from('proc_def_approval_state')
                .update({
                    hq_status: 'pending',
                    hq_reviewed_at: null,
                    hq_review_comment: null,
                    field_status: 'pending',
                    field_reviewed_at: null,
                    field_review_comment: null,
                    updated_at: new Date().toISOString()
                })
                .eq('id', reviewId)
                .eq('state', 'in_review')
                .select()
                .single();

            if (error) throw error;

            // 이력 기록
            if (data) {
                await supabase.from('proc_def_approval_history').insert({
                    proc_def_id: data.proc_def_id,
                    review_id: data.id,
                    action: 'reset_approvals',
                    from_state: 'in_review',
                    to_state: 'in_review',
                    actor_id: 'system',
                    actor_name: 'System',
                    comment: '모델 수정으로 인한 승인 내역 초기화',
                    tenant_id: window.$tenantName
                });
            }

            return data;
        } catch (e) {
            console.error('[ProcessGPTBackend] resetApprovals error:', e);
            return null;
        }
    }

    /**
     * Self-Approval 체크: 기안자와 현재 사용자가 동일한지 확인
     */
    async checkSelfApproval(reviewId: string): Promise<boolean> {
        const supabase = window.$supabase;
        if (!supabase) return false;

        try {
            const state = await this.getApprovalStateById(reviewId);
            if (!state) return false;

            const { data: authData } = await supabase.auth.getUser();
            if (!authData?.user) return false;

            const { data: userData } = await supabase.from('users').select('username').eq('id', authData.user.id).limit(1).maybeSingle();

            const currentUserName = userData?.username || authData.user.email || '';
            return state.submitted_by === currentUserName;
        } catch (e) {
            return false;
        }
    }

    /**
     * 3-Way Inbox 데이터 조회
     * @param inbox - 'approval' | 'reopen' | 'submissions'
     */
    async getReviewBoardByInbox(inbox: 'approval' | 'reopen' | 'submissions'): Promise<any[]> {
        const supabase = window.$supabase;
        if (!supabase) return [];
        const tenantId = window.$tenantName;

        try {
            let userId = '';
            let userName = '';
            const { data: authData } = await supabase.auth.getUser();
            if (authData?.user) {
                userId = authData.user.id;
                const { data: userData } = await supabase
                    .from('users')
                    .select('username')
                    .eq('id', authData.user.id)
                    .limit(1)
                    .maybeSingle();
                userName = userData?.username || authData.user.email || '';
            }

            let query = supabase.from('v_review_board').select('*').eq('tenant_id', tenantId);

            switch (inbox) {
                case 'approval':
                    // 내가 HQ 또는 Field 검토자로 지정된 건 (pending 상태)
                    query = query.or(
                        `and(hq_reviewer_id.eq.${userId},hq_status.eq.pending),and(field_reviewer_id.eq.${userId},field_status.eq.pending),assigned_reviewer_id.eq.${userId}`
                    );
                    break;
                case 'reopen':
                    // Re-open 요청 건 (Master 전용)
                    query = query.eq('state', 'reopen_requested');
                    break;
                case 'submissions':
                    // 내가 상신한 건
                    query = query.eq('submitted_by', userName);
                    break;
            }

            const { data, error } = await query.order('updated_at', { ascending: false });
            if (error) throw error;
            return data || [];
        } catch (e) {
            console.error('[ProcessGPTBackend] getReviewBoardByInbox error:', e);
            return [];
        }
    }

    /**
     * 스냅샷 저장 (stage 진입 시점의 BPMN 상태)
     */
    async saveSnapshot(reviewId: string, procDefId: string, stage: string, bpmnXml: string, bpmnJson?: any): Promise<any> {
        const supabase = window.$supabase;
        if (!supabase) return null;

        try {
            const state = await this.getApprovalStateById(reviewId);
            const { data, error } = await supabase
                .from('proc_def_snapshots')
                .insert({
                    review_id: reviewId,
                    proc_def_id: procDefId,
                    stage,
                    major_version: state?.major_version,
                    minor_version: state?.minor_version,
                    bpmn_xml: bpmnXml,
                    bpmn_json: bpmnJson || null,
                    tenant_id: window.$tenantName
                })
                .select()
                .single();

            if (error) throw error;
            return data;
        } catch (e) {
            console.error('[ProcessGPTBackend] saveSnapshot error:', e);
            return null;
        }
    }

    /**
     * 스냅샷 조회 (비교용)
     */
    async getSnapshots(reviewId: string): Promise<any[]> {
        const supabase = window.$supabase;
        if (!supabase) return [];

        try {
            const { data, error } = await supabase
                .from('proc_def_snapshots')
                .select('*')
                .eq('review_id', reviewId)
                .order('created_at', { ascending: true });

            if (error) throw error;
            return data || [];
        } catch (e) {
            console.error('[ProcessGPTBackend] getSnapshots error:', e);
            return [];
        }
    }

    /**
     * 진행 중인(활성) 승인 건 조회 (draft/confirmed/rejected/cancelled 제외)
     */
    async getActiveApprovalState(procDefId: string): Promise<any> {
        const supabase = window.$supabase;
        if (!supabase) return null;

        try {
            const { data, error } = await supabase
                .from('proc_def_approval_state')
                .select('*')
                .eq('proc_def_id', procDefId)
                .eq('tenant_id', window.$tenantName)
                .not('state', 'in', '("draft","published","rejected","cancelled","archived")')
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (error) throw error;
            return data;
        } catch (e) {
            console.error('[ProcessGPTBackend] getActiveApprovalState error:', e);
            return null;
        }
    }

    /**
     * 승인 상태 변경 내부 메서드
     * - submit: 항상 새 리뷰 건 INSERT (per-submission)
     * - approve_hq/approve_field: 병렬 승인 처리, 양측 완료 시 자동 공람 진입
     * - publish: proc_def.bpmn 반영 + 구버전 아카이빙
     * - request_reopen: Published → reopen_requested
     * - approve_reopen/reject_reopen: Master 판단
     * @param procDefIdOrReviewId - submit/request_reopen 시 proc_def_id, 그 외 review_id 또는 proc_def_id
     */
    private async _changeApprovalState(
        procDefIdOrReviewId: string,
        action: string,
        toState: string,
        comment?: string,
        options?: {
            version?: string;
            assignedReviewer?: { id: string; name: string };
            reviewers?: {
                hq?: { id: string; name: string };
                field?: { id: string; name: string };
            };
        }
    ): Promise<any> {
        const supabase = window.$supabase;
        if (!supabase) throw new Error('Supabase not initialized');

        // Supabase auth에서 유저 정보 조회
        let userId = 'anonymous';
        let userName = 'Anonymous';
        try {
            const { data: authData } = await supabase.auth.getUser();
            if (authData?.user) {
                userId = authData.user.id;
                const { data: userData } = await supabase
                    .from('users')
                    .select('username, email')
                    .eq('id', authData.user.id)
                    .limit(1)
                    .maybeSingle();
                userName = userData?.username || authData.user.email || 'Anonymous';
            }
        } catch (authErr) {
            console.warn('Failed to get user info for approval:', authErr);
        }
        const now = new Date().toISOString();

        try {
            let currentState: any = null;
            let procDefId: string;

            if (action === 'submit' || action === 'request_reopen') {
                // submit/request_reopen: procDefIdOrReviewId는 proc_def_id
                procDefId = procDefIdOrReviewId;
                if (action === 'request_reopen') {
                    // Published 상태의 최신 리뷰 조회
                    currentState = await this.getApprovalState(procDefIdOrReviewId);
                }
            } else {
                // 다른 액션: reviewId(UUID) 또는 proc_def_id로 조회
                const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(procDefIdOrReviewId);
                if (isUUID) {
                    currentState = await this.getApprovalStateById(procDefIdOrReviewId);
                }
                if (!currentState) {
                    currentState = await this.getApprovalState(procDefIdOrReviewId);
                }
                if (!currentState) {
                    throw new Error('No active review found for: ' + procDefIdOrReviewId);
                }
                procDefId = currentState.proc_def_id;
            }

            const fromState = currentState?.state || 'draft';

            if (action === 'submit') {
                // version이 없으면 최신 버전 자동 조회
                let submitVersion = options?.version || null;
                if (!submitVersion) {
                    try {
                        const { data: latestVer } = await supabase
                            .from('proc_def_version')
                            .select('version')
                            .eq('proc_def_id', procDefId)
                            .eq('tenant_id', window.$tenantName)
                            .order('timeStamp', { ascending: false })
                            .limit(1)
                            .maybeSingle();
                        if (latestVer?.version) {
                            submitVersion = latestVer.version;
                        }
                    } catch (e) {
                        console.warn('[_changeApprovalState] Failed to fetch latest version:', e);
                    }
                }

                // 새 리뷰 건 INSERT (병렬 승인 검토자 포함)
                const stateData: any = {
                    proc_def_id: procDefId,
                    state: toState,
                    version: submitVersion,
                    submitted_by: userName,
                    submitted_at: now,
                    submit_comment: comment || null,
                    // 병렬 승인 검토자 지정
                    hq_reviewer_id: options?.reviewers?.hq?.id || null,
                    hq_reviewer_name: options?.reviewers?.hq?.name || null,
                    hq_status: 'pending',
                    field_reviewer_id: options?.reviewers?.field?.id || null,
                    field_reviewer_name: options?.reviewers?.field?.name || null,
                    field_status: 'pending',
                    tenant_id: window.$tenantName,
                    created_at: now,
                    updated_at: now
                };

                const { data, error } = await supabase.from('proc_def_approval_state').insert(stateData).select().single();

                if (error) throw error;
                currentState = data;
            } else {
                // 기존 리뷰 건 UPDATE
                const updateData: any = {
                    state: toState,
                    updated_at: now
                };

                // 다음 담당자 지정
                if (options?.assignedReviewer) {
                    updateData.assigned_reviewer_id = options.assignedReviewer.id;
                    updateData.assigned_reviewer_name = options.assignedReviewer.name;
                }

                switch (action) {
                    // === 병렬 승인 (HQ) ===
                    case 'approve_hq':
                        updateData.hq_status = 'approved';
                        updateData.hq_reviewed_at = now;
                        updateData.hq_review_comment = comment || null;
                        // 양측 모두 승인 완료 시 → 자동 공람 진입
                        if (currentState.field_status === 'approved') {
                            updateData.state = 'public_feedback';
                            updateData.public_feedback_started_at = now;
                            updateData.public_feedback_ends_at = new Date(Date.now() + getPublicFeedbackDays() * 24 * 60 * 60 * 1000).toISOString();
                            toState = 'public_feedback';
                        }
                        break;

                    // === 1단계 승인 (Field) ===
                    // 본사 + 현업 병렬 승인에서 사용하던 hq_status === 'approved' 게이트 제거.
                    // 본사 단계가 UI에서 빠지면서 hq_status 가 영구 'pending' 으로 남아
                    // 1단계 승인 후 2단계(공람)로 넘어가지 못하던 문제 수정 — 현업 승인만으로 진입한다.
                    case 'approve_field':
                        updateData.field_status = 'approved';
                        updateData.field_reviewed_at = now;
                        updateData.field_review_comment = comment || null;
                        updateData.state = 'public_feedback';
                        updateData.public_feedback_started_at = now;
                        updateData.public_feedback_ends_at = new Date(Date.now() + getPublicFeedbackDays() * 24 * 60 * 60 * 1000).toISOString();
                        toState = 'public_feedback';
                        break;

                    // === 공람 조기 종료 ===
                    case 'end_public_feedback':
                        updateData.public_feedback_auto_transitioned = true;
                        break;

                    // === 병렬 반려 ===
                    case 'reject_hq':
                        updateData.hq_status = 'rejected';
                        updateData.hq_reviewed_at = now;
                        updateData.hq_review_comment = comment || null;
                        updateData.rejected_by_id = userId;
                        updateData.rejected_by_name = userName;
                        updateData.rejected_at = now;
                        updateData.reject_comment = `[HQ] ${comment || ''}`;
                        break;

                    case 'reject_field':
                        updateData.field_status = 'rejected';
                        updateData.field_reviewed_at = now;
                        updateData.field_review_comment = comment || null;
                        updateData.rejected_by_id = userId;
                        updateData.rejected_by_name = userName;
                        updateData.rejected_at = now;
                        updateData.reject_comment = `[Field] ${comment || ''}`;
                        break;

                    // === 최종 배포 ===
                    case 'publish':
                        updateData.published_by_id = userId;
                        updateData.published_by_name = userName;
                        updateData.published_at = now;
                        updateData.publish_comment = comment || null;
                        // 거버넌스 버전 규칙:
                        // - 최초 배포(major_version=0): v1.0
                        // - Re-open Draft(major_version이 이미 N+1로 설정됨): 그대로 유지
                        const currentMajor = currentState.major_version || 0;
                        if (currentMajor === 0) {
                            // 최초 배포: v0.x → v1.0
                            updateData.major_version = 1;
                            updateData.minor_version = 0;
                            updateData.version_label = 'v1.0';
                        } else {
                            // Re-open 후 배포: major는 draft 생성 시 이미 설정됨, minor=0 확정
                            updateData.major_version = currentMajor;
                            updateData.minor_version = 0;
                            updateData.version_label = `v${currentMajor}.0`;
                        }
                        // proc_def.bpmn 반영
                        try {
                            let publishVersion = currentState.version;

                            // version이 없으면 최신 버전 자동 조회 (fallback)
                            if (!publishVersion) {
                                const { data: latestVer } = await supabase
                                    .from('proc_def_version')
                                    .select('version')
                                    .eq('proc_def_id', procDefId)
                                    .eq('tenant_id', window.$tenantName)
                                    .order('timeStamp', { ascending: false })
                                    .limit(1)
                                    .maybeSingle();
                                if (latestVer?.version) {
                                    publishVersion = latestVer.version;
                                }
                            }

                            if (publishVersion) {
                                const { data: versionData } = await supabase
                                    .from('proc_def_version')
                                    .select('*')
                                    .eq('proc_def_id', procDefId)
                                    .eq('version', publishVersion)
                                    .eq('tenant_id', window.$tenantName)
                                    .limit(1)
                                    .maybeSingle();
                                if (versionData?.snapshot) {
                                    const procDefUpdate: any = { bpmn: versionData.snapshot };
                                    if (versionData.definition) procDefUpdate.definition = versionData.definition;
                                    await supabase
                                        .from('proc_def')
                                        .update(procDefUpdate)
                                        .eq('id', procDefId)
                                        .eq('tenant_id', window.$tenantName);

                                    // 이전 published 태그 해제 (동일 proc_def의 다른 버전들)
                                    await supabase
                                        .from('proc_def_version')
                                        .update({ version_tag: null })
                                        .eq('proc_def_id', procDefId)
                                        .eq('tenant_id', window.$tenantName)
                                        .eq('version_tag', 'published');

                                    // 현재 버전에 published 태그 설정
                                    await supabase
                                        .from('proc_def_version')
                                        .update({ version_tag: 'published' })
                                        .eq('arcv_id', versionData.arcv_id);
                                }
                            } else {
                                console.warn('[ProcessGPTBackend] publish: No version found for proc_def_id:', procDefId);
                            }
                            // 이전 published 건 아카이빙
                            await supabase
                                .from('proc_def_approval_state')
                                .update({ state: 'archived', updated_at: now })
                                .eq('proc_def_id', procDefId)
                                .eq('state', 'published')
                                .eq('tenant_id', window.$tenantName)
                                .neq('id', currentState.id);
                        } catch (publishErr) {
                            console.warn('[ProcessGPTBackend] Failed to update proc_def.bpmn on publish:', publishErr);
                        }
                        break;

                    // === Re-open 요청 ===
                    case 'request_reopen':
                        updateData.reopen_requested_by = userName;
                        updateData.reopen_requested_at = now;
                        updateData.reopen_reason = comment || null;
                        break;

                    case 'approve_reopen':
                        updateData.reopen_approved_by = userName;
                        updateData.reopen_approved_at = now;
                        break;

                    case 'reject_reopen':
                        // 현행 유지: published로 복원
                        updateData.reopen_reason = null;
                        updateData.reopen_requested_by = null;
                        updateData.reopen_requested_at = null;
                        break;

                    // === 기존 액션 하위호환 ===
                    case 'reject':
                        updateData.rejected_by_id = userId;
                        updateData.rejected_by_name = userName;
                        updateData.rejected_at = now;
                        updateData.reject_comment = comment || null;
                        break;
                    case 'reopen':
                        break;
                    case 'cancel':
                        updateData.reject_comment = comment || 'Cancelled due to new version save';
                        break;
                }

                const { data, error } = await supabase
                    .from('proc_def_approval_state')
                    .update(updateData)
                    .eq('id', currentState.id)
                    .select()
                    .single();

                if (error) throw error;
                currentState = data;
            }

            // 이력 기록 (review_id 연결)
            await supabase.from('proc_def_approval_history').insert({
                proc_def_id: procDefId,
                review_id: currentState.id,
                action: action,
                from_state: fromState,
                to_state: toState,
                actor_id: userId,
                actor_name: userName,
                comment: comment || null,
                tenant_id: window.$tenantName
            });

            // 공람 자동 진입 시 스냅샷 저장
            if (toState === 'public_feedback') {
                try {
                    const { data: procDef } = await supabase
                        .from('proc_def')
                        .select('bpmn')
                        .eq('id', procDefId)
                        .eq('tenant_id', window.$tenantName)
                        .maybeSingle();
                    if (procDef?.bpmn) {
                        await this.saveSnapshot(currentState.id, procDefId, 'public_feedback', procDef.bpmn);
                    }
                } catch (snapErr) {
                    console.warn('[ProcessGPTBackend] Failed to save public_feedback snapshot:', snapErr);
                }
            }

            return currentState;
        } catch (e) {
            console.error('[ProcessGPTBackend] _changeApprovalState error:', e);
            throw e;
        }
    }

    /**
     * 승인 이력 조회
     * @param procDefIdOrReviewId - proc_def_id 또는 review_id
     * @param byReviewId - true이면 review_id로 조회
     */
    async getApprovalHistory(procDefIdOrReviewId: string, byReviewId?: boolean): Promise<any[]> {
        const supabase = window.$supabase;
        if (!supabase) return [];

        try {
            let query = supabase.from('proc_def_approval_history').select('*').eq('tenant_id', window.$tenantName);

            if (byReviewId) {
                query = query.eq('review_id', procDefIdOrReviewId);
            } else {
                query = query.eq('proc_def_id', procDefIdOrReviewId);
            }

            const { data, error } = await query.order('created_at', { ascending: false });

            if (error) throw error;
            return data || [];
        } catch (e) {
            console.error('[ProcessGPTBackend] getApprovalHistory error:', e);
            return [];
        }
    }

    // =====================================================
    // Review Board & KPI API
    // =====================================================

    /**
     * 리뷰 보드 데이터 조회 (v_review_board 뷰) - 리뷰 건별 조회
     */
    async getReviewBoardData(): Promise<any[]> {
        const supabase = window.$supabase;
        if (!supabase) return [];
        const tenantId = window.$tenantName;

        try {
            // Try view first
            const { data, error } = await supabase
                .from('v_review_board')
                .select('*')
                .eq('tenant_id', tenantId)
                .order('updated_at', { ascending: false });

            if (!error && data) return data;
        } catch (e) {
            console.warn('[ProcessGPTBackend] v_review_board not available, using fallback:', e);
        }

        // Fallback: direct query (리뷰 건별)
        try {
            const { data: states, error: stErr } = await supabase
                .from('proc_def_approval_state')
                .select('*')
                .eq('tenant_id', tenantId)
                .order('updated_at', { ascending: false });
            if (stErr || !states) return [];

            const procDefIds = [...new Set(states.map((s: any) => s.proc_def_id))];
            if (!procDefIds.length) return [];

            const { data: defs } = await supabase
                .from('proc_def')
                .select('id, name, owner')
                .eq('tenant_id', tenantId)
                .eq('isdeleted', false)
                .in('id', procDefIds);
            const defMap: Record<string, any> = {};
            (defs || []).forEach((d: any) => {
                defMap[d.id] = d;
            });

            return states
                .filter((s: any) => defMap[s.proc_def_id])
                .map((s: any) => {
                    const def = defMap[s.proc_def_id];
                    return {
                        review_id: s.id,
                        proc_def_id: s.proc_def_id,
                        process_name: def.name,
                        owner: def.owner,
                        state: s.state,
                        version: s.version || null,
                        submitted_by: s.submitted_by,
                        submitted_at: s.submitted_at,
                        reviewer_level1_name: s.reviewer_level1_name,
                        reviewed_at_level1: s.reviewed_at_level1,
                        confirmed_by_name: s.confirmed_by_name,
                        confirmed_at: s.confirmed_at,
                        rejected_by_name: s.rejected_by_name,
                        rejected_at: s.rejected_at,
                        reject_comment: s.reject_comment,
                        comment_count: 0,
                        tenant_id: s.tenant_id,
                        updated_at: s.updated_at
                    };
                });
        } catch (e) {
            console.error('[ProcessGPTBackend] getReviewBoardData fallback error:', e);
            return [];
        }
    }

    /**
     * 2.3: Cross-version Governance Timeline
     * 특정 프로세스의 모든 리뷰 사이클과 이력을 시간순으로 조합
     */
    async getCrossVersionTimeline(procDefId: string): Promise<any[]> {
        const supabase = window.$supabase;
        if (!supabase) return [];
        const tenantId = window.$tenantName;

        try {
            // 1. 해당 proc_def_id의 모든 approval_state (리뷰 사이클) 조회
            const { data: cycles, error: cycleErr } = await supabase
                .from('proc_def_approval_state')
                .select('*')
                .eq('proc_def_id', procDefId)
                .eq('tenant_id', tenantId)
                .order('created_at', { ascending: true });

            if (cycleErr) throw cycleErr;

            // 2. 해당 proc_def_id의 모든 approval_history 조회
            const { data: actions, error: actErr } = await supabase
                .from('proc_def_approval_history')
                .select('*')
                .eq('proc_def_id', procDefId)
                .eq('tenant_id', tenantId)
                .order('created_at', { ascending: true });

            if (actErr) throw actErr;

            // 3. 두 데이터를 합산해서 시간순 정렬
            const timeline: any[] = [];

            // 리뷰 사이클 시작점 추가
            (cycles || []).forEach((c: any) => {
                timeline.push({
                    type: 'cycle_start',
                    cycle_id: c.id,
                    version: c.version || '',
                    state: c.state,
                    created_at: c.created_at
                });
            });

            // 개별 액션 추가
            (actions || []).forEach((a: any) => {
                timeline.push({
                    type: 'action',
                    cycle_id: a.review_id,
                    action: a.action,
                    actor_id: a.actor_id,
                    actor_name: a.actor_name,
                    comment: a.comment,
                    from_state: a.from_state,
                    to_state: a.to_state,
                    resolved: a.resolved,
                    resolve_action_text: a.resolve_action_text,
                    created_at: a.created_at
                });
            });

            // 최근 날짜순 정렬 (descending)
            timeline.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

            return timeline;
        } catch (e) {
            console.error('[ProcessGPTBackend] getCrossVersionTimeline error:', e);
            return [];
        }
    }

    /**
     * KPI 파이프라인 요약 (v_kpi_pipeline_summary 뷰)
     */
    async getKpiPipelineSummary(): Promise<any> {
        const supabase = window.$supabase;
        if (!supabase) return null;

        try {
            const { data, error } = await supabase
                .from('v_kpi_pipeline_summary')
                .select('*')
                .eq('tenant_id', window.$tenantName)
                .maybeSingle();

            if (error) throw error;
            return data;
        } catch (e) {
            console.error('[ProcessGPTBackend] getKpiPipelineSummary error:', e);
            return null;
        }
    }

    /**
     * KPI 도메인별 진행 현황 (v_kpi_domain_progress 뷰)
     */
    async getKpiDomainProgress(): Promise<any[]> {
        const supabase = window.$supabase;
        if (!supabase) return [];

        try {
            const { data, error } = await supabase.from('v_kpi_domain_progress').select('*').eq('tenant_id', window.$tenantName);

            if (error) throw error;
            return data || [];
        } catch (e) {
            console.error('[ProcessGPTBackend] getKpiDomainProgress error:', e);
            return [];
        }
    }

    /**
     * KPI 주간 배포 속도 (v_weekly_deployment_velocity 뷰)
     */
    async getKpiWeeklyVelocity(weeks = 10): Promise<any[]> {
        const supabase = window.$supabase;
        if (!supabase) return [];

        try {
            const { data, error } = await supabase
                .from('v_weekly_deployment_velocity')
                .select('*')
                .eq('tenant_id', window.$tenantName)
                .order('week_start', { ascending: false })
                .limit(weeks);

            if (error) throw error;
            return (data || []).reverse();
        } catch (e) {
            console.error('[ProcessGPTBackend] getKpiWeeklyVelocity error:', e);
            return [];
        }
    }

    /**
     * KPI 목표 조회 (kpi_targets 테이블)
     */
    async getKpiTargets(): Promise<any[]> {
        const supabase = window.$supabase;
        if (!supabase) return [];

        try {
            const { data, error } = await supabase
                .from('kpi_targets')
                .select('*')
                .eq('tenant_id', window.$tenantName)
                .order('period_start', { ascending: false });

            if (error) throw error;
            return data || [];
        } catch (e) {
            console.error('[ProcessGPTBackend] getKpiTargets error:', e);
            return [];
        }
    }

    /**
     * KPI 목표 생성/수정 (kpi_targets 테이블 upsert)
     */
    async upsertKpiTarget(targetData: any): Promise<any> {
        const supabase = window.$supabase;
        if (!supabase) throw new Error('Supabase not initialized');

        try {
            const payload = {
                ...targetData,
                tenant_id: window.$tenantName,
                updated_at: new Date().toISOString()
            };
            const { data, error } = await supabase
                .from('kpi_targets')
                .upsert(payload, { onConflict: 'tenant_id,period_type,period_start' })
                .select()
                .maybeSingle();

            if (error) throw error;
            return data;
        } catch (e) {
            console.error('[ProcessGPTBackend] upsertKpiTarget error:', e);
            throw e;
        }
    }

    /**
     * KPI 지표 목표 조회 (kpi_indicators 테이블)
     */
    async getKpiIndicators(): Promise<any[]> {
        const supabase = window.$supabase;
        if (!supabase) return [];

        try {
            const { data, error } = await supabase
                .from('kpi_indicators')
                .select('*')
                .eq('tenant_id', window.$tenantName)
                .order('created_at', { ascending: true });

            if (error) throw error;
            return data || [];
        } catch (e) {
            console.error('[ProcessGPTBackend] getKpiIndicators error:', e);
            return [];
        }
    }

    /**
     * KPI 지표 목표 생성/수정 (kpi_indicators 테이블 upsert)
     */
    async upsertKpiIndicator(indicatorData: any): Promise<any> {
        const supabase = window.$supabase;
        if (!supabase) throw new Error('Supabase not initialized');

        try {
            const payload: any = {
                ...indicatorData,
                tenant_id: window.$tenantName,
                updated_at: new Date().toISOString()
            };
            // id가 없으면 insert가 되도록 키를 제거한다.
            if (!payload.id) delete payload.id;
            const { data, error } = await supabase.from('kpi_indicators').upsert(payload, { onConflict: 'id' }).select().maybeSingle();

            if (error) throw error;
            return data;
        } catch (e) {
            console.error('[ProcessGPTBackend] upsertKpiIndicator error:', e);
            throw e;
        }
    }

    /**
     * KPI 지표 목표 삭제 (kpi_indicators 테이블)
     */
    async deleteKpiIndicator(id: string): Promise<void> {
        const supabase = window.$supabase;
        if (!supabase) throw new Error('Supabase not initialized');

        try {
            const { error } = await supabase.from('kpi_indicators').delete().eq('id', id).eq('tenant_id', window.$tenantName);
            if (error) throw error;
        } catch (e) {
            console.error('[ProcessGPTBackend] deleteKpiIndicator error:', e);
            throw e;
        }
    }

    /**
     * 최신 버전 번호 조회
     */
    async getLatestVersionNumber(procDefId: string): Promise<string> {
        const supabase = window.$supabase;
        if (!supabase) return '1.0';

        try {
            const { data, error } = await supabase
                .from('proc_def_version')
                .select('version')
                .eq('proc_def_id', procDefId)
                .eq('tenant_id', window.$tenantName)
                .order('version', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (error) throw error;
            return data?.version || '1.0';
        } catch (e) {
            console.error('[ProcessGPTBackend] getLatestVersionNumber error:', e);
            return '1.0';
        }
    }

    // ---------------------------------------------------------------
    // BPMN 인앱 단위 테스트 — 백엔드 test_mode.py 라우트 호출.
    // 경로: 게이트웨이 /completion/** → completion-service(/test/*)
    // ---------------------------------------------------------------
    /**
     * 프로세스의 시작 액티비티를 "엔진에게 물어본다".
     *
     * 시작 지점 판별은 실행 엔진의 판단이어야 하는데, 그동안 화면마다 프론트가 각자 계산했고
     * 규칙이 서로 달라 잘못된 액티비티가 열리는 문제가 있었다.
     * 이제 엔진의 판별 로직(ProcessDefinition.find_initial_activity)을 그대로 호출한다.
     *
     * 네트워크/서버 오류로 실패하면 null 을 돌려준다. 호출부는 utils/processStart 의
     * 동일 규칙 구현으로 폴백해 화면이 멈추지 않게 한다.
     */
    async getStartActivity(payload: {
        process_definition_id?: string;
        definition?: any;
        version_tag?: string;
        version?: number | string;
        arcv_id?: string;
    }): Promise<{ startEventId: string | null; activityId: string | null; activity: any } | null> {
        try {
            const response = await axios.post(
                '/completion/process-definition/start-activity',
                { ...payload, tenant_id: getTenantId() },
                { headers: { 'Content-Type': 'application/json' } }
            );
            const data = response?.data;
            if (!data || !data.activityId) return null;
            return data;
        } catch (e) {
            console.warn('[getStartActivity] 엔진 조회 실패 — 로컬 판별로 폴백합니다.', e);
            return null;
        }
    }

    async testInitiate(payload: {
        process_definition_id: string;
        target_activity_id?: string;
        given?: Record<string, any>;
        version_tag?: string;
        version?: number | string;
        email?: string;
    }) {
        const input: any = { ...payload };
        if (!input.email) input.email = localStorage.getItem('email') || undefined;
        input.tenant_id = window.$tenantName;
        const response = await axios.post(
            '/completion/test/initiate',
            { input },
            {
                headers: { 'Content-Type': 'application/json' }
            }
        );
        return response?.data || null;
    }

    async testComplete(payload: { task_id: string; form_values?: Record<string, any>; timeout_ms?: number }) {
        const input: any = { ...payload };
        input.tenant_id = window.$tenantName;
        const response = await axios.post(
            '/completion/test/complete',
            { input },
            {
                headers: { 'Content-Type': 'application/json' }
            }
        );
        return response?.data || null;
    }

    async testCleanup(procInstId: string) {
        if (!procInstId) return null;
        const response = await axios.post(
            `/completion/test/cleanup/${encodeURIComponent(procInstId)}`,
            {},
            {
                headers: { 'Content-Type': 'application/json' }
            }
        );
        return response?.data || null;
    }

    async getDelegationHistory(taskId: string) {
        if (!taskId) return [];
        const { data, error } = await window.$supabase
            .from('delegation_history')
            .select('*')
            .eq('task_id', taskId)
            .order('created_at', { ascending: false });
        if (error) throw new Error(error.message);
        return data || [];
    }

    async addDelegationHistory(record: {
        task_id: string;
        from_user_id: string;
        from_username: string;
        to_user_id: string;
        to_username: string;
        reason?: string;
        status?: string;
    }) {
        const { data, error } = await window.$supabase.from('delegation_history').insert(record).select().single();
        if (error) throw new Error(error.message);
        return data;
    }
}

export default ProcessGPTBackend;
