// 예전 주소(movelens.mysitebox.workers.dev)로 들어오면 대표 주소 movelens.lumenlab.page 의 같은 페이지로 영구 이동(301).
// 공유 링크의 ?user=&game= 은 그대로 붙여 넘기고, #pgn= 처럼 # 뒤에 붙은 것은 브라우저가 알아서 이어 붙인다.
// 대표 주소로 온 요청은 이 폴더의 파일을 그대로 보여 준다. 서버 코드라 .assetsignore 로 공개하지 않는다.
const HOME = "https://movelens.lumenlab.page";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname.endsWith(".workers.dev")) {
      return Response.redirect(HOME + url.pathname + url.search, 301);
    }
    return env.ASSETS.fetch(request);
  },
};
