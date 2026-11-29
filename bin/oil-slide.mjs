#!/usr/bin/env node
// One entry point for `npx -y github:oil-oil/oil-slide <command>`: no skill install needed.
const IMAGE_COMMANDS = new Set(['login', 'logout', 'whoami', 'balance', 'image', 'status', 'pref']);
const argv = process.argv.slice(2);
const command = argv[0];

const HELP = `Oil Slide 命令行（需要 Node.js 22+）

  npx -y github:oil-oil/oil-slide connect <文件夹> [--allow-write]   把本机文件夹连到 slide.oiloil.org 的网页工作台
  npx -y github:oil-oil/oil-slide connect <文件夹> --mcp-stdio       作为本地 MCP 服务器给 Claude Code、Cursor 使用
  npx -y github:oil-oil/oil-slide login | whoami | balance | logout   账号与积分
  npx -y github:oil-oil/oil-slide image "<图片说明>" --out out.png    用 Oil Slide 积分生图`;

if (!command || command === '--help' || command === '-h' || command === 'help') {
  console.log(HELP);
} else if (command === 'connect') {
  const { main } = await import('../oil-slide/scripts/oiloil-connect.mjs');
  process.exitCode = await main(argv);
} else if (IMAGE_COMMANDS.has(command)) {
  const { main } = await import('../oil-slide/scripts/oiloil-image.mjs');
  process.exitCode = await main(argv);
} else {
  console.error(`未知命令：${command}\n\n${HELP}`);
  process.exitCode = 2;
}
