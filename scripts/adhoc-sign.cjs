/**
 * electron-builder afterPack 钩子：为 macOS 产物补 ad-hoc 签名。
 *
 * 为什么需要它：CI 上没有 Apple Developer 证书，workflow 里设置了
 * CSC_IDENTITY_AUTO_DISCOVERY=false，electron-builder 会**完全跳过**签名。
 * 跳过后 .app 只剩 Electron 二进制自带的 linker-signed 签名（Identifier=Electron、
 * Info.plist 未绑定、Sealed Resources=none），`codesign --verify` 直接失败，
 * 装机后系统会把应用判成「已损坏 / 无法验证」，右键打开也可能无效。
 *
 * 没有证书只能做 ad-hoc 签名（`-`），它过不了 Gatekeeper 公证，但能让 bundle 的
 * 签名自洽：helper、framework 与外层 .app 的封签完整，`codesign --verify --strict`
 * 通过，系统至少能给出「未验证开发者」这种可放行的提示，而不是「已损坏」。
 *
 * 时机：afterPack 在打包后、生成 dmg/exe 之前执行，因此镜像里的应用是签好的。
 * 注意顺序必须是「先深处再外层」——这也是 codesign --deep 帮我们做的事。
 */
const { execFileSync } = require('node:child_process')
const path = require('node:path')

/** 执行命令并透传输出，失败时让构建中断（签名失败不该静默放过） */
function run(cmd, args) {
  execFileSync(cmd, args, { stdio: 'inherit' })
}

exports.default = async function afterPack(context) {
  // 只有 macOS 产物需要签名，Windows 直接跳过
  if (context.electronPlatformName !== 'darwin') return

  const appName = context.packager.appInfo.productFilename
  const appPath = path.join(context.appOutDir, `${appName}.app`)

  console.log(`[adhoc-sign] 补 ad-hoc 签名：${appPath}`)
  run('codesign', ['--force', '--deep', '--sign', '-', appPath])
  // 签完立刻自检：签名不完整就在这里失败，不要留到用户装完才发现
  run('codesign', ['--verify', '--strict', '--deep', appPath])
  console.log('[adhoc-sign] 签名校验通过')
}
