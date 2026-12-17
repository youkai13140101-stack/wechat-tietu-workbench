#!/usr/bin/env node
import { readdir } from 'node:fs/promises';
import net from 'node:net';
import { SKILLS_ROOT } from './lib/paths.mjs';

function checkPortFree(port) {
  return new Promise((resolve) => {
    const tester = net.createServer()
      .once('error', () => resolve(false))
      .once('listening', () => tester.once('close', () => resolve(true)).close())
      .listen(port, '127.0.0.1');
  });
}

async function main() {
  console.log('\n================================================');
  console.log('  微信贴图号创作工作台 · 本地环境体检');
  console.log('================================================\n');

  let hasError = false;

  // 1. Node.js 版本
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (nodeMajor >= 18) {
    console.log(`[通过] Node.js 版本：v${process.versions.node}`);
  } else {
    console.log(`[失败] Node.js 版本过低（v${process.versions.node}），请升级到 Node.js 18 或 22 LTS`);
    hasError = true;
  }

  // 2. @resvg/resvg-js 渲染引擎实测
  try {
    const { Resvg } = await import('@resvg/resvg-js');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" fill="#20292D"/></svg>';
    const png = new Resvg(svg).render().asPng();
    console.log(`[通过] 代码级封面渲染引擎（@resvg/resvg-js）加载与测试渲染成功（${png.length} 字节）`);
  } catch (err) {
    console.log(`[失败] 未安装 @resvg/resvg-js 渲染依赖：${err.message}`);
    console.log('       修复命令：npm install --registry=https://registry.npmmirror.com');
    hasError = true;
  }

  // 3. 赛道配置检查
  try {
    const dirs = (await readdir(SKILLS_ROOT, { withFileTypes: true }))
      .filter((d) => d.isDirectory() && d.name.startsWith('tietu-'));
    console.log(`[通过] 已加载内置贴图赛道模板：${dirs.length} 个（目录：${SKILLS_ROOT}）`);
  } catch (err) {
    console.log(`[警告] 读取赛道目录失败：${err.message}`);
  }

  // 4. 默认端口检查
  const portFree = await checkPortFree(3789);
  if (portFree) {
    console.log('[通过] 默认端口 3789 可用');
  } else {
    console.log('[提示] 默认端口 3789 已被占用，启动时工作台会自动顺延到 3790–3799 可用端口');
  }

  console.log('\n------------------------------------------------');
  if (hasError) {
    console.log('结论：存在阻塞项，请先按上方提示修复后再启动工作台。');
    process.exit(1);
  } else {
    console.log('结论：环境体检全部通过！可以运行 npm start 或双击启动脚本打开工作台。');
  }
}

main();
