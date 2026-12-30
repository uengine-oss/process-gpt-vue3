package shop;

import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.context.TestPropertySource;

import java.io.IOException;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** 앞단 프록시용 머리글은 설정한 설치에서만 넘긴다. */
class FrontProxyHeadersTest {

    private static final String[] SENT = {
            "x-playground-email: a@example.test", "X-Playground-Email: b@example.test", "X-PLAYGROUND-EmployeeNo: 1",
            "x-playground-added-later: v", "X-SSO-Proxy-Key: k1", "x-sso-proxy-key: k2", "X-SSO-PROXY-KEY: k3",
            "X-Other: kept", "X-Other: twice"};

    @Nested
    class 기본 extends GatewayTestSupport {
        @ParameterizedTest
        @ValueSource(strings = {"/completion/set-tenant", "/external-forms/f1", "/process-gpt-deepagents/skills"})
        void 지운다(String path) throws IOException {
            assertEquals(200, send("POST", path, SENT));
            assertEquals(List.of(), frontProxyHeaders());
            assertEquals(List.of("kept", "twice"), lastHeaders.getAll("X-Other"));
        }

        @Test
        void 로그인한_호출에서도_지운다() throws IOException {
            String[] sent = Arrays.copyOf(SENT, SENT.length + 1);
            sent[SENT.length] = "Authorization: Bearer " + token("acme", TEST_KEY);
            assertEquals(200, send("POST", "/completion/auth/sso/exchange", sent));
            assertEquals(List.of(), frontProxyHeaders());
        }
    }

    @Nested
    @TestPropertySource(properties = "GATEWAY_FORWARD_FRONT_PROXY_HEADERS=true")
    class 설정한_설치 extends GatewayTestSupport {
        @Test
        void 그대로_넘긴다() throws IOException {
            assertEquals(200, send("POST", "/completion/set-tenant", SENT));
            // 대소문자만 다른 같은 이름이 섞이면 게이트웨이가 값을 되풀이해 넘기므로 값의 종류만 본다.
            assertEquals(Set.of("a@example.test", "b@example.test"), Set.copyOf(lastHeaders.getAll("x-playground-email")));
            assertEquals(Set.of("k1", "k2", "k3"), Set.copyOf(lastHeaders.getAll("x-sso-proxy-key")));
            assertEquals(List.of("1"), lastHeaders.getAll("x-playground-employeeno"));
        }
    }

    private static List<String> frontProxyHeaders() {
        return GatewayTestSupport.lastHeaders.entries().stream()
                .map(entry -> entry.getKey().toLowerCase(Locale.ROOT))
                .filter(name -> name.startsWith("x-playground") || name.startsWith("x-sso"))
                .toList();
    }
}
