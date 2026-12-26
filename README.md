# 小茶代理 Windows 版

简捷的 Windows 代理客户端,Throne / v2rayN 的结合体:分组、测速、一键连接。
界面中文,深浅色跟随系统,托盘常驻。

版权所有 © 小茶软件说

内核:[Mihomo](https://github.com/MetaCubeX/mihomo) v1.19.36(支持 Hysteria2 / TUIC / VLESS-Reality / VMess / Trojan / Shadowsocks / AnyTLS / Naive / Sudoku v2 等)。
本仓库只放客户端源码(MIT);内核二进制不进仓库,构建时从 MetaCubeX 官方 release 下载打包,内核本身遵循 GPL-3.0。TUN 用的 wintun.dll 来自 [wintun.net](https://www.wintun.net) 官方包,构建时一并下载。

## 更新日志

- v0.1.2:修内核首启失败(原 DNS 配置触发 GeoIP 数据库下载,国内直连 GitHub 失败导致内核退出、测速全超时);7890/9090 被占用时自动换端口;内核启动失败界面红条报错+查看日志/重启内核按钮;日志落盘到数据目录 app.log,日志抽屉可一键导出 .txt
- v0.1.1:加版权说明
- v0.1.0:首版

## 功能

- **导入**:订阅链接(Clash YAML / base64 通用订阅)、粘贴分享链接(vmess / vless / trojan / ss / hysteria2 / tuic / anytls,一行一个或整段 base64)
- **分组**:订阅自动建组、手动新建/改名/删除、勾选批量移动、更新订阅
- **测速**:单节点 / 本组 / 全部测速,走内核 delay API,UDP 协议(Hy2/TUIC)也能测;并发 10
- **连接**:单击选节点、双击或点「连接」一键连;系统代理模式自动设置并在断开/退出时恢复原设置
- **TUN 模式**:开关接管全部流量,需以管理员身份运行(界面有「管理员重启」按钮)
- **模式**:规则 / 全局切换(规则:局域网与 .cn 直连,其余走代理)
- **状态**:当前节点、连接时长、上下行速度与总流量、连接数
- 搜索、按延迟/名称排序、日志查看、托盘菜单连接/断开

## 用法

1. 解压 zip,双击 `xiaocha-proxy.exe`(免安装)
2. 左边「订阅链接导入」填订阅地址,或「粘贴分享链接」贴节点
3. 点「测速全部」看延迟,双击节点连接
4. 断开点右上角「断开」,系统代理自动恢复

数据存在 `%APPDATA%\xiaocha-proxy-windows\`(节点、分组、设置),删掉即重置。

注意:

- TUN 模式必须管理员运行,否则内核启动失败;普通上网用系统代理模式就够了
- 系统代理只对遵循系统代理的软件生效;不走系统代理的软件需要 TUN
- 关闭窗口是最小化到托盘,右键托盘图标「退出」才真退出(退出会恢复系统代理)

## 构建

需要 Node.js 18+。

```bash
npm install
npm run build:win   # 下载内核+wintun,打包 win32-x64 到 dist/
```

产物:`dist/xiaocha-proxy-win32-x64/`,整个文件夹 zip 即可分发。
指定内核版本:`MIHOMO_VERSION=v1.19.36 npm run fetch-core`。
开发运行:`npm run fetch-core && npm start`(非 Windows 上系统代理/TUN 不生效,其余可调界面)。

## 结构

- `main.js` 主进程:内核启停/配置生成/系统代理注册表/托盘/IPC
- `lib/parsers.js` 分享链接与订阅解析 → Mihomo proxy 对象
- `renderer/` 界面(原生 HTML/CSS/JS,无框架)
- `scripts/fetch-core.js` 构建时下载内核与 wintun

## 版权与 License

版权所有 © 小茶软件说

客户端源码采用 MIT License(见 `LICENSE`),版权归小茶软件说所有;MIT 许可允许使用、复制、修改与分发,但须保留版权与许可声明。
Mihomo 内核遵循 GPL-3.0,wintun 按其官方许可;内核与 wintun 二进制不进本仓库,构建时从官方 release 下载打包。
