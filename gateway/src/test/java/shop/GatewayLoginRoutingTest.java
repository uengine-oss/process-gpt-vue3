package shop;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.IOException;
import java.util.List;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 주소마다 어디에 닿는지를 게이트웨이 전체로 확인한다. */
class GatewayLoginRoutingTest extends GatewayTestSupport {

    @ParameterizedTest
    @MethodSource("openPaths")
    void 예외_주소는_토큰_없이_엔진에_그대로_닿는다(String path) throws IOException {
        assertEquals(200, send("POST", path + "?a=1"));
        assertEquals(List.of("POST " + path.substring("/completion".length()) + "?a=1"), engineCalls);
    }

    @ParameterizedTest
    @MethodSource("openPaths")
    void 예외_주소와_글자가_다르면_확인한다(String path) throws IOException {
        String name = path.substring("/completion/".length());
        for (String other : List.of(
                path + "-other", path + "-other/items/1", path + "/", path + "/items", path + "//items",
                path + ";a=b", path + ";a=b/items", path + "%2Fitems", path + "%2fitems", path + "%252Fitems",
                path + "%0A", path + "%00", path + "%20",
                path + "/../role-binding", path + "/%2e%2e/role-binding", path + "/..;/role-binding", path + "/./",
                "/completion//" + name, "//completion/" + name, "/completion/./" + name, "/./completion/" + name,
                "/completion/x/../" + name, "/x/../completion/" + name, "/completion/" + name.toUpperCase(),
                "/COMPLETION/" + name, "/completion;a=b/" + name, "/%63ompletion/" + name, "/completion%2F" + name,
                "/completion%2f" + name + "/items", "/completion\\" + name)) {
            engineCalls.clear();
            int status = send("GET", other);
            if (other.startsWith("/completion/") || other.startsWith("/completion;")) {
                assertEquals(401, status, other);
            }
            assertTrue(engineCalls.isEmpty(), other + " → " + engineCalls);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "/completion/role-binding", "/completion/role-binding%0A", "/completion/role-binding%0D",
            "/completion/role-binding%C2%85", "/completion/role-binding%E2%80%A8", "/completion/systems/a%0Ab",
            "/completion;a=b/role-binding", "/completion;/role-binding", "/completion//role-binding",
            "/completion/%72ole-binding", "/completion/an-address-added-later", "/completion", "/completion/",
            "/memento/documents/list", "/memento/a%0A", "/memento;a=b/documents/list",
            "/agent/chat", "/agent/a%0A", "/agent;a=b/chat", "/mcp/a/tools", "/mcp/a%0A", "/mcp;a=b/a/tools",
            "/robo/terms", "/robo/a%0A", "/robo;a=b/terms"})
    void 그_밖의_주소는_확인한다(String path) throws IOException {
        assertEquals(401, send("GET", path));
        assertEquals(List.of(), engineCalls);
        assertEquals(List.of(), otherCalls);
    }

    @Test
    void 맞는_토큰은_헤더로도_쿠키로도_지나간다() throws IOException {
        String token = token("acme", TEST_KEY);
        assertEquals(200, send("GET", "/completion/systems/1?b=2", "Authorization: Bearer " + token));
        assertEquals(200, send("POST", "/completion/upload", "Cookie: access_token=" + token));
        assertEquals(200, send("GET", "/memento/documents/list", "Authorization: Bearer " + token));
        assertEquals(List.of("GET /systems/1?b=2", "POST /upload"), engineCalls);
        assertEquals(List.of("GET /documents/list"), otherCalls);
    }

    @Test
    void 서명이나_테넌트가_다른_토큰은_401_이다() throws IOException {
        assertEquals(401, send("GET", "/completion/systems/1",
                "Authorization: Bearer " + token("acme", "another-key-0123456789abcdef0123456789")));
        assertEquals(401, send("GET", "/completion/systems/1", "Authorization: Bearer " + token("other", TEST_KEY)));
        assertEquals(List.of(), engineCalls);
    }

    @Test
    void 만료된_토큰은_401_이다() throws IOException {
        assertEquals(401, send("GET", "/completion/systems/1",
                "Authorization: Bearer " + token("acme", TEST_KEY, -60_000)));
        assertEquals(List.of(), engineCalls);
    }

    @Test
    void 테넌트를_바꾸는_요청은_예전_테넌트의_토큰으로도_지나간다() throws IOException {
        assertEquals(200, send("POST", "/completion/set-tenant", "Authorization: Bearer " + token("other", TEST_KEY)));
        assertEquals(List.of("POST /set-tenant"), engineCalls);
    }

    @Test
    void 다른_출처의_사전_확인은_토큰_없이_게이트웨이가_답한다() throws IOException {
        assertEquals(200, send("OPTIONS", "/completion/upload",
                "Origin: https://localhost", "Access-Control-Request-Method: POST"));
        assertEquals(List.of(), engineCalls);
    }

    @ParameterizedTest
    @ValueSource(strings = {"/", "/external-forms/f1", "/lite/api/me", "/mcp-validator/validate", "/agent-router/a/warmup"})
    void 화면과_다른_서비스는_예전처럼_토큰_없이_지나간다(String path) throws IOException {
        assertEquals(200, send("GET", path));
        assertEquals(1, otherCalls.size());
    }

    static Stream<String> openPaths() {
        return LoginPathRules.OPEN_PATHS.stream().sorted();
    }
}
