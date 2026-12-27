package shop;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.Set;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 주소마다 로그인 확인을 받는지를 표로 고정한다. */
class LoginPathRulesTest {

    @Test
    void 예외_주소는_이_일곱뿐이다() {
        assertEquals(Set.of(
                "/completion/complete",
                "/completion/vision-complete",
                "/completion/set-tenant",
                "/completion/invite-user",
                "/completion/create-user",
                "/completion/update-user",
                "/completion/set-initial-info"), LoginPathRules.OPEN_PATHS);
    }

    @ParameterizedTest
    @MethodSource("openPaths")
    void 예외_주소는_확인하지_않는다(String path) {
        assertFalse(LoginPathRules.requiresLogin(path));
    }

    @ParameterizedTest
    @MethodSource("openPaths")
    void 예외_주소와_글자가_다르면_확인한다(String path) {
        String name = path.substring("/completion/".length());
        String firstEncoded = "%" + Integer.toHexString(name.charAt(0)) + name.substring(1);
        for (String other : new String[]{
                path + "-other", path + "-other/items/1", path + "d", path + "/", path + "/items", path + "//",
                path + ";a=b", path + "%2Fitems", path + "%20", path + "%0A", path + "%00", path + "/../role-binding",
                "/completion//" + name, "/completion/./" + name, "/completion/x/../" + name,
                "/completion/" + firstEncoded, "/completion/" + name.toUpperCase(),
                "/completion;a=b/" + name, "/%63ompletion/" + name, "/completion%2F" + name}) {
            assertTrue(LoginPathRules.requiresLogin(other), other);
        }
    }

    /** 화면 · 휴대폰이 부르는 엔진 주소와 엔진의 나머지 주소. */
    @ParameterizedTest
    @ValueSource(strings = {
            "/completion", "/completion/", "/completion/health", "/completion/static/a.js",
            "/completion/upload", "/completion/role-binding", "/completion/initiate", "/completion/handover-suggest",
            "/completion/generate-name", "/completion/get-feedback", "/completion/get-feedback-diff",
            "/completion/get-rework-activities", "/completion/rework-complete", "/completion/process-search",
            "/completion/vision-process-search", "/completion/process-definition/start-activity",
            "/completion/process-image/", "/completion/process-var-sql", "/completion/process-var-sql/invoke",
            "/completion/process-data-query", "/completion/process-data-query/invoke", "/completion/audio-stream",
            "/completion/langchain-chat/messages", "/completion/langchain-chat/embeddings",
            "/completion/langchain-chat/sanity-check", "/completion/langchain-chat/count-tokens",
            "/completion/multi-agent/chat", "/completion/multi-agent/fetch-data", "/completion/multi-agent/health-check",
            "/completion/mcp-tools", "/completion/validate-and-improve",
            "/completion/regression-run", "/completion/regression-scenarios",
            "/completion/test/initiate", "/completion/test/complete", "/completion/test/cleanup/i.1",
            "/completion/auth/sso/exchange", "/completion/auth/sso/refresh-role",
            "/completion/admin-requests/create", "/completion/admin-requests/list", "/completion/admin-requests/my",
            "/completion/admin-requests/approve", "/completion/admin-requests/reject",
            "/completion/dashboard/executive-summary", "/completion/operational-board/items",
            "/completion/api/v1/processes", "/completion/api/v1/projects/mappings",
            "/completion/suppliers/search", "/completion/systems/1", "/completion/an-address-added-later",
            "/memento/documents/list", "/agent/chat", "/mcp/a/sse", "/robo/terms",
            "/memento", "/agent", "/mcp", "/robo",
            "/memento/a%0A", "/memento;a=b/documents/list", "/agent;a=b/chat", "/mcp/a%0Ab", "/robo/a%E2%80%A8b"})
    void 그_밖의_주소는_확인한다(String path) {
        assertTrue(LoginPathRules.requiresLogin(path));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "", "/", "/health", "/index.html", "/todolist", "/external-forms/f1", "/m/", "/lite/api/me",
            "/mcp-validator/validate", "/agent-router/a/warmup", "/api/agent-feedback/x", "/process-gpt-deepagents/skills",
            "/completions", "/Completion/complete"})
    void 다른_서비스와_화면_주소는_예전처럼_확인하지_않는다(String path) {
        assertFalse(LoginPathRules.requiresLogin(path));
    }

    static Stream<String> openPaths() {
        return LoginPathRules.OPEN_PATHS.stream().sorted();
    }
}
