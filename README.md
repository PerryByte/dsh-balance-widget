<div align="center">
  <img src="./icon.svg" width="52" alt="">
  <h1>DSH 实时余额</h1>
  <p>在 DeepSeek Harness 侧栏的昵称旁查看余额，回复结束后自动刷新。</p>
  <p><strong>v1.3.0</strong> · <a href="#安装">安装</a> · <a href="#常见问题">常见问题</a> · <a href="https://github.com/PerryByte/dsh-balance-widget/issues">反馈问题</a></p>
  <img src="./balance-demo.png" width="760" alt="浅色和深色侧栏中，钱包图标和示例余额 ¥38.40 显示在昵称右侧">
  <p><sub>浅色与深色布局预览，昵称和金额均为示例。</sub></p>
</div>

## 使用方式

登录 DeepSeek 账号后，展开侧栏即可看到余额。插件沿用 DSH 的登录状态，无需另填 API Key。

| 操作 | 效果 |
| --- | --- |
| 鼠标悬停在余额上 | 查看完整金额、赠金和最近更新时间 |
| 点击余额或钱包图标 | 立即查询，成功后短暂显示对勾 |
| 收起侧栏 | 仅保留钱包图标，悬停仍可查看余额 |
| 回复结束或手动停止 | 立即查询余额。窗口在前台时，每 15 秒额外刷新一次 |

**金额包含同币种赠金。** 例如普通余额 ¥35.00、赠金 ¥3.40，侧栏显示 ¥38.40。人民币和美元分开显示，不做汇率换算。正余额不足一分时显示 `<¥0.01`。

## 安装

适用于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 桌面版。请先启动一次 DSH，并确认终端可运行 `dsh` 和 `git`。

```sh
git clone https://github.com/PerryByte/dsh-balance-widget.git
cd dsh-balance-widget
dsh plugin --profile desktop add .
```

完全退出 DSH 后重新打开，在「插件」中确认 **实时余额** 已启用。请保留克隆的目录，桌面版可能通过本地链接加载它。

<details>
<summary>更新或卸载</summary>

在插件源码目录中运行以下命令更新。若安装方式为本地链接，拉取代码后重启 DSH 即可。

```sh
git pull --ff-only
```

若要卸载，先执行以下命令，再重启 DSH。

```sh
dsh plugin --profile desktop remove @local/dsh-balance-widget
```

更多安装方式见 [DSH 命令行参考](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/reference/README.zh.md)。

</details>

## 常见问题

**哪些版本可以用？**

已用 DSH `0.4.0-rc.1` 自带的 React 和侧栏样式做模拟测试。插件允许 `0.5.x` 试运行，尚未实机验证。暂不支持 `0.6` 及以上版本。

**余额跑到昵称上方了怎么办？**

当 DSH 改变账号行布局时，插件会回到侧栏底部，避免遮住账号菜单。重新识别到账号行后会自动归位。若完全看不到插件，请先检查登录状态、插件是否启用以及 DSH 版本。

**余额没变化，如何判断是否更新成功？**

悬停查看最近更新时间。查询超过 12 秒会超时，插件会自动重试。连续失败时，已有金额会带警示，表示这是上次查询结果。若无法订阅回复结束事件，仍可用前台定时刷新和点击刷新。

**余额数据会发到哪里？**

插件只通过 DSH 的 `account/getBalance` 接口查询当前账号，不向第三方上传余额。切换账号时会清空旧值。提交 [Issue](https://github.com/PerryByte/dsh-balance-widget/issues/new) 时，请附上 DSH 版本和复现步骤，截图中请遮挡昵称、头像和余额。

## 本地测试

安装 Node.js 22 或更高版本后，在项目根目录运行以下命令。测试使用模拟钱包数据，无需登录。

```sh
node --test tests/*.test.cjs
```
