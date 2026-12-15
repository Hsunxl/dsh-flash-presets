// pwsh-slim 三因子消融评估插件（实验 1：2x2x2 = 8 臂）。
// 因子（config 缺省全 false；本包零依赖，loader 对无 Config schema 的插件原样传 config）：
//   description  D：true = 在 pwsh 工具描述前前置 PWSH_ROUTING_NOTE（与 lib/pwsh-slim.js 逐字一致）；false = 宿主原文
//   promptSection C：true = 注册 systemPrompt section（文案同 D）；false = 不注册
//   dispatch     M：true = tools/execute waterfall 把 pwsh 上的 POSIX 首 token 命令重定向到 fl_bash；false = 什么都不做
import { installAblationPlugin } from "./lib/plugin.js";

export const name = "pwsh-ab-eval";
export const inject = ["tools", "systemPrompt", "agents"];

export function apply(ctx, config) {
  installAblationPlugin(ctx, config);
}

export default { name, inject, apply };
