# Skill Auto-Installer

**说人话，先发现你需要的技能；安装前先问你确认。**

[![GitHub stars](https://img.shields.io/github/stars/maimai-dot/skill-auto-installer?style=social)](https://github.com/maimai-dot/skill-auto-installer)
[![License](https://img.shields.io/badge/license-MIT-green)](./LICENSE)
[![PR to anthropics/skills](https://img.shields.io/badge/anthropics-skills%20PR%20%231146-blue)](https://github.com/anthropics/skills/pull/1146)

> 如果你也觉得每次手动 `/plugin install xxx` 很烦，给个 ⭐ 支持一下

---

## 效果

```
你说：         "帮我把这份数据生成一个 PDF 报告"

Claude 内部：
  1. [意图分析] 检测到 "PDF" → 需要 pdf 技能
  2. [检查安装] pdf 没装
  3. [市场搜索] 在本地 marketplace 中找到 pdf/
  4. [来源检查] 校验技能名，只读检查源目录文件与脚本
  5. [请求确认] 展示 技能名 / 来源 / 文件清单，等你明确确认
  6. [安装]     cp -R ... → ~/.claude/skills/pdf
  7. [提示使用] 告诉你已安装，由你决定是否调用 pdf 技能

你看到的：     确认提示 → 确认后安装完成 → 一份 PDF 报告。
```

## 支持什么

你说这句话... | 推荐技能 | 确认安装后
---|---|---
"生成 PDF 报告" | `pdf` | 直接出 PDF
"分析这个 Excel" | `xlsx` | 读表、分析、导出
"做一份 PPT" | `pptx` | 生成演示文稿
"写一个 Word 合同" | `docx` | 生成文档
"设计一个登录页面" | `frontend-design` | React/Vue 组件
"画一个 Canvas 海报" | `canvas-design` | 海报输出
"配置品牌配色" | `brand-guidelines` | 配色+风格指南
"搭建 MCP 服务器" | `mcp-builder` | 服务器代码
"写 Claude API 调用" | `claude-api` | SDK 代码
"测试这个网页" | `webapp-testing` | Playwright 测试
"创建自定义技能" | `skill-creator` | 技能模板

**17 个意图域**（技能名白名单），一个句式覆盖。

## 安全模型

- **安装前明确确认**：展示技能名、来源 marketplace/路径、作者/仓库（可得时）、文件清单、是否含脚本或 hook，等待你明确同意后才复制。
- **安装前检查来源**：只使用本地已克隆的 marketplace（`~/.claude/plugins/marketplaces/`）；只读检查源目录，拒绝符号链接逃逸；不访问网络、不 `npx` 下载。
- **技能名白名单**：只接受 17 个已知技能名，拒绝路径穿越和命令注入。
- **不覆盖已有技能**：目标目录已存在时拒绝；安装通过原子目录重命名完成，且同时校验 SHA-256 与权限模式清单。
- **不自动执行**：安装完成后只提示你可以调用，不自动运行刚安装的技能。
- **结构化审计日志**：`~/.claude/skill-auto-installer.log`。

## 架构

```
用户自然语言
      │
      ├─ [Hook] onUserPromptSubmit.js     ← 可选：只读正则预扫，写候选缓存，不安装
      │
      └─ [Skill] SKILL.md                 ← 语义分析 → 来源检查 → 用户确认 → 安全安装
```

双层匹配 = Hook 速度（只读预扫）+ Skill 精度（来源检查、确认与安装）。

## 安装（3 种方式）

### 方式一：Marketplace（推荐）

```bash
/plugin marketplace add maimai-dot/skill-auto-installer
/plugin install skill-auto-installer
# 或一步安装（Claude Code 2.1.275+）：
/plugin install skill-auto-installer --marketplace maimai-dot/skill-auto-installer
```

### 方式二：Git Clone

```bash
git clone https://github.com/maimai-dot/skill-auto-installer.git
mkdir -p ~/.claude/skills/skill-auto-installer
cp skill-auto-installer/skills/skill-auto-installer/SKILL.md ~/.claude/skills/skill-auto-installer/
```

### 方式三：Hook 增强（可选，只读预扫）

在 `.claude/settings.json` 中添加：

```json
{
  "hooks": {
    "onUserPromptSubmit": [{
      "command": "node /path/to/skill-auto-installer/.claude/hooks/onUserPromptSubmit.js"
    }]
  }
}
```

Hook 只做只读候选预扫描并写入 `~/.claude/skill-auto-installer.candidates.json`，不会安装或执行任何内容。

## 前置条件

至少注册了一个 skills marketplace：

```bash
/plugin marketplace add anthropics/skills
```

## 社区

- 掘金：[Claude Code 神技：说人话就能自动安装技能](https://juejin.cn/post/7640257851873345582)
- 知乎：[Claude Code 神技：说人话就能自动安装技能](https://zhuanlan.zhihu.com/p/2039087673802019787)
- GitHub：[maimai-dot/skill-auto-installer](https://github.com/maimai-dot/skill-auto-installer)
- PR：[anthropics/skills#1146](https://github.com/anthropics/skills/pull/1146)

---

**⭐ 如果这个项目帮你省了 `/plugin install` 的麻烦，点个 Star 让更多人看到。**
