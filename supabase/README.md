# 《键盘追缉》后端

Supabase Auth 负责邮箱验证码和会话。Edge Function `keychase` 验证账号，从输入和时间记录复算成绩。对局数据只保存成绩和开局配置。

## 本地运行

1. 启动 Docker。运行 `npm ci` 和 `npm run backend:start`。
2. 复制 `.env.example` 为 `.env.local`，将 `npm exec -- supabase status` 显示的 Publishable（或 anon）公钥填入 `VITE_SUPABASE_PUBLISHABLE_KEY`。保留示例的本地 URL 和登录开关。
3. 运行 `npm run dev`。在封面点「开始游戏」，再点「登录」并填入一个测试邮箱。打开 [本地邮件收件箱](http://127.0.0.1:54324) 获取验证码。
4. 进入游戏后，在「账号」里保存昵称，再从「排行榜」开始排位挑战。运行 `npm test` 检查客户端和后端共用的计分规则。

修改后端或计分规则后，运行 `npm run backend:build` 重新生成 Edge Function 入口。发布影响计分或文章顺序的改动时，将 `src/ranked.js` 的规则版本加一，并一起发布前端与函数。

## GitHub Pages 和线上邮件

- 生产构建从 `.env.production` 读取项目 URL 和公开密钥，因此可以查看公开榜单。更换项目时更新这两个值。
- 公开发码前，在 Resend 验证发信域名并在 Supabase Auth 配置自定义 SMTP。把 Supabase 的 Confirm signup 和 Magic Link 模板设为 [邮箱验证码模板](templates/email-code.html)，验证码有效期设为 600 秒。发信配置保存在 Supabase。
- 验证公开邮箱收信后，把仓库变量 `VITE_EMAIL_LOGIN_ENABLED` 设为 `true` 并重新构建前端。

## API

路径以 `/functions/v1/keychase` 开头。除公开排行榜外，调用时需携带登录会话的 Bearer token。

| 入口 | 用途 |
| --- | --- |
| `GET /leaderboard?scope=all&language=zh&difficulty=normal` | 查询指定语言和难度的总榜前 30 名。登录后同时返回个人总榜名次和最佳成绩 |
| `GET /profile`、`POST /profile` | 读取或保存自己的昵称 |
| `POST /runs` | 为所选语言、难度和规则版本发放账号绑定的对局 |
| `POST /finish` | 提交对局 ID 和计时输入并取得已结算成绩。可用同一对局 ID 重试 |

排位挑战采用 20 毫秒固定步长，首个正确字符启动计时。同一天、同语言、同难度的玩家使用相同地图种子、文章顺序和行人提示触发规则。排位计时连续进行，已发放的对局在 15 分钟后到期。总榜按语言和难度区分，每位玩家以历史最好成绩上榜。榜单按服务端复算的里程排序，同分按成绩通过校验的先后排序。
