// {{title}} — Box3 Studio 极简模板入口
const app = document.querySelector<HTMLDivElement>('#app');
if (app) {
  app.innerHTML = `
    <main style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;background:#0e1016;color:#f2b23e">
      <div style="text-align:center">
        <h1 style="margin:0 0 8px;font-size:28px">{{title}}</h1>
        <p style="margin:0;color:#9aa4b8">在 Box3 Studio 里打开「脚本」即可开始编写玩法</p>
      </div>
    </main>`;
}

// 玩法入口：游戏开始后每秒打一次日志
export function gameStart(): void {
  let tick = 0;
  const timer = setInterval(() => {
    tick += 1;
    console.log('[{{slug}}] tick', tick);
    if (tick >= 60) clearInterval(timer);
  }, 1000);
}
