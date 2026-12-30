package shop;

import io.netty.handler.codec.http.HttpHeaders;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.cloud.gateway.config.GatewayProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import reactor.core.publisher.Mono;
import reactor.netty.DisposableServer;
import reactor.netty.http.server.HttpServer;

import java.io.IOException;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * 실제 라우트(application.yml 의 docker 프로필)로 게이트웨이를 띄우고, 뒤 서비스 자리에는 받은 주소를 적어 두는
 * 대역 서버를 세운다. 주소 글자를 바꾸지 않고 보내려고 소켓에 요청을 그대로 쓴다.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("docker")
@Import(GatewayTestSupport.StubServices.class)
abstract class GatewayTestSupport {

    static final String TEST_KEY = "gateway-routing-test-key-0123456789abcdef";
    static final String HOST = "acme.example.test";

    static final List<String> engineCalls = new CopyOnWriteArrayList<>();
    static final List<String> otherCalls = new CopyOnWriteArrayList<>();
    static final DisposableServer engine = stub(engineCalls);
    static final DisposableServer others = stub(otherCalls);

    /** 대역이 마지막으로 받은 머리글. */
    static volatile HttpHeaders lastHeaders;

    @Value("${local.server.port}")
    int port;

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry registry) {
        // JwtVerifier 는 System property 를 읽는다. 공개키 주소도 대역으로 돌려 바깥에 요청하지 않는다.
        System.setProperty("SECRET_KEY", TEST_KEY);
        System.setProperty("SUPABASE_JWKS_URL", "http://127.0.0.1:" + others.port() + "/jwks");
    }

    @TestConfiguration
    static class StubServices {
        /** 라우트의 조건 · 경로 재작성은 그대로 두고 보낼 곳만 대역으로 바꾼다. */
        @Bean
        static BeanPostProcessor routeTargets() {
            return new BeanPostProcessor() {
                @Override
                public Object postProcessAfterInitialization(Object bean, String name) {
                    if (bean instanceof GatewayProperties properties) {
                        properties.getRoutes().forEach(route -> route.setUri(URI.create("http://127.0.0.1:"
                                + ("completion".equals(route.getId()) ? engine : others).port())));
                    }
                    return bean;
                }
            };
        }
    }

    @BeforeEach
    void clear() {
        engineCalls.clear();
        otherCalls.clear();
        lastHeaders = null;
    }

    private static DisposableServer stub(List<String> calls) {
        return HttpServer.create().host("127.0.0.1").port(0)
                .handle((request, response) -> request.receive().then(Mono.defer(() -> {
                    if (!"/jwks".equals(request.uri())) {
                        lastHeaders = request.requestHeaders().copy();
                        calls.add(request.method() + " " + request.uri());
                    }
                    return response.sendString(Mono.just("{}")).then();
                })))
                .bindNow();
    }

    int send(String method, String target, String... headers) throws IOException {
        try (Socket socket = new Socket("127.0.0.1", port)) {
            socket.setSoTimeout(10_000);
            StringBuilder request = new StringBuilder(method + " " + target + " HTTP/1.1\r\nHost: " + HOST
                    + "\r\nConnection: close\r\nContent-Length: 0\r\n");
            for (String header : headers) {
                request.append(header).append("\r\n");
            }
            socket.getOutputStream().write(request.append("\r\n").toString().getBytes(StandardCharsets.US_ASCII));
            String answer = new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            return Integer.parseInt(answer.split(" ", 3)[1]);
        }
    }

    static String token(String tenant, String key) {
        return token(tenant, key, 60_000);
    }

    static String token(String tenant, String key, long expiresInMillis) {
        return Jwts.builder()
                .subject("u1")
                .claims(Map.of("app_metadata", Map.of("tenant_id", tenant)))
                .expiration(new Date(System.currentTimeMillis() + expiresInMillis))
                .signWith(Keys.hmacShaKeyFor(key.getBytes(StandardCharsets.UTF_8)))
                .compact();
    }
}
