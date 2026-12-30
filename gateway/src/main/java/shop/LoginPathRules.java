package shop;

import org.springframework.http.server.PathContainer;

import java.util.Set;

/**
 * 주소가 로그인 확인을 받는지 정한다.
 *
 * - CHECKED_SERVICES 의 서비스로 가는 주소는 모두 로그인 확인을 받는다.
 * - OPEN_PATHS 에 적힌 주소만 예외다. 요청에 적힌 글자 그대로를 목록과 견주므로 끝 빗금 · 하위 경로 ·
 *   인코딩이 다르면 다른 주소로 본다. 예외가 필요한 주소가 새로 생기면 이 목록에 직접 더한다.
 */
final class LoginPathRules {

    /** 첫 경로 조각이 이 이름인 주소는 로그인 확인을 받는다. */
    static final Set<String> CHECKED_SERVICES = Set.of("completion", "memento", "agent", "mcp", "robo");

    /** 게이트웨이가 로그인을 확인하지 않고 넘기는 주소. 부르는 곳은 change gateway-exact-paths 의 design.md 표에 있다. */
    static final Set<String> OPEN_PATHS = Set.of(
            "/completion/complete",
            "/completion/vision-complete",
            "/completion/set-tenant",
            "/completion/invite-user",
            "/completion/create-user",
            "/completion/update-user",
            "/completion/set-initial-info");

    private LoginPathRules() {
    }

    /** @param rawPath 디코드하지 않은 요청 경로 — 라우트가 뒤 서비스로 넘기는 값과 같은 글자다 */
    static boolean requiresLogin(String rawPath) {
        return !OPEN_PATHS.contains(rawPath) && CHECKED_SERVICES.contains(serviceOf(rawPath));
    }

    /** 라우트의 Path 조건과 같은 방식(PathContainer)으로 읽은 첫 경로 조각. */
    private static String serviceOf(String rawPath) {
        for (PathContainer.Element element : PathContainer.parsePath(rawPath).elements()) {
            if (element instanceof PathContainer.PathSegment segment) {
                // 인코딩한 빗금은 라우트에서 한 조각으로 읽히지만, 여기서는 앞쪽 이름까지만 본다.
                return segment.valueToMatch().split("/", 2)[0];
            }
        }
        return "";
    }
}
