const fs = require("fs");
const path = require("path");
const os = require("os");

/**
 * Skill Auto-Installer — read-only pre-scan hook.
 *
 * Detects intent keywords and resolves candidate skill directories in local
 * marketplaces, then writes the candidates to a JSON cache for the
 * skill-auto-installer SKILL.md to use. It never installs, copies or executes
 * anything; installation always requires explicit user confirmation through
 * the skill workflow.
 */

const HOME = process.env.HOME || os.homedir();
const CLAUDE_DIR = path.join(HOME, ".claude");
const SKILLS_DIR = path.join(CLAUDE_DIR, "skills");
const MARKETPLACES_DIR = path.join(CLAUDE_DIR, "plugins", "marketplaces");
const CANDIDATES_FILE = path.join(CLAUDE_DIR, "skill-auto-installer.candidates.json");

const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const ALLOWED_SKILLS = new Set([
  "pdf", "xlsx", "pptx", "docx", "frontend-design", "algorithmic-art",
  "canvas-design", "brand-guidelines", "theme-factory", "mcp-builder",
  "claude-api", "webapp-testing", "web-artifacts-builder",
  "slack-gif-creator", "internal-comms", "doc-coauthoring", "skill-creator",
]);

// Keyword → skill mapping for read-only pre-scan
const INTENT_MAP = [
  { kw: /\b(pdf|export.*pdf|生成.*pdf|pdf.*报告|打印.*pdf|转.*pdf)\b/i, skill: "pdf" },
  { kw: /\b(excel|xlsx|电子表格|表格|数据.*导出|csv|sheet)\b/i, skill: "xlsx" },
  { kw: /\b(ppt|pptx|演示|幻灯片|presentation|slides)\b/i, skill: "pptx" },
  { kw: /\b(docx|doc\b|word|合同|简历|文档.*生成|模板)\b/i, skill: "docx" },
  { kw: /\b(前端|页面|UI|组件|landing|hero|界面.*设计|网页.*设计)\b/i, skill: "frontend-design" },
  { kw: /\b(算法.*艺术|分形|generative.*art|creative.*coding|p5|processing)\b/i, skill: "algorithmic-art" },
  { kw: /\b(canvas|海报|视觉|图形.*设计|design.*canvas)\b/i, skill: "canvas-design" },
  { kw: /\b(品牌|logo|配色|风格.*指南|brand|guideline)\b/i, skill: "brand-guidelines" },
  { kw: /\b(主题|暗色.*模式|dark.*mode|theme|样式.*变量|CSS.*token)\b/i, skill: "theme-factory" },
  { kw: /\b(mcp|server.*工具|model.*context.*protocol)\b/i, skill: "mcp-builder" },
  { kw: /\b(claude.*api|anthropic.*sdk|模型.*调用|prompt.*cach)\b/i, skill: "claude-api" },
  { kw: /\b(e2e|playwright|浏览器.*测试|webapp.*test|自动化.*测试)\b/i, skill: "webapp-testing" },
  { kw: /\b(artifact|web.*构件|交互.*组件|沙箱)\b/i, skill: "web-artifacts-builder" },
  { kw: /\b(slack|gif|动图|表情)\b/i, skill: "slack-gif-creator" },
  { kw: /\b(内部.*通讯|公告|通知|status.*report)\b/i, skill: "internal-comms" },
  { kw: /\b(文档.*协作|写作.*助手|coauthor)\b/i, skill: "doc-coauthoring" },
  { kw: /\b(创建.*技能|custom.*skill|skill.*creator)\b/i, skill: "skill-creator" },
];

function isValidSkillName(name) {
  return typeof name === "string" && SKILL_NAME_RE.test(name) && ALLOWED_SKILLS.has(name);
}

function isInstalled(skillName) {
  if (!isValidSkillName(skillName)) return false;
  return fs.existsSync(path.join(SKILLS_DIR, skillName, "SKILL.md"));
}

function isInside(rootReal, candidateReal) {
  return candidateReal === rootReal || candidateReal.startsWith(rootReal + path.sep);
}

function findSkillDirs(rootDir, skillName) {
  const matches = [];
  let rootReal;
  try {
    rootReal = fs.realpathSync(rootDir);
  } catch {
    return matches;
  }

  const maxDepth = 4;
  function walk(dir, depth) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.name === skillName && depth <= maxDepth &&
          fs.existsSync(path.join(full, "SKILL.md"))) {
        try {
          const realMatch = fs.realpathSync(full);
          if (isInside(rootReal, realMatch) && !matches.includes(realMatch)) {
            matches.push(realMatch);
          }
        } catch {
          // unreadable or broken symlink — skip
        }
      }
      if (depth < maxDepth) walk(full, depth + 1);
    }
  }

  walk(rootDir, 0);
  return matches;
}

function findSkillInMarketplaces(skillName) {
  if (!isValidSkillName(skillName)) return [];
  let marketplaces;
  try {
    marketplaces = fs.readdirSync(MARKETPLACES_DIR, { withFileTypes: true });
  } catch {
    return [];
  }

  const sources = [];
  for (const mp of marketplaces) {
    if (!mp.isDirectory() || mp.isSymbolicLink() || mp.name.startsWith(".")) continue;
    const mpPath = path.join(MARKETPLACES_DIR, mp.name);
    for (const match of findSkillDirs(mpPath, skillName)) {
      if (!sources.includes(match)) sources.push(match);
    }
  }
  return sources;
}

function writeCandidates(prompt, candidates) {
  const payload = {
    generated_at: new Date().toISOString(),
    prompt_excerpt: prompt.slice(0, 200),
    candidates,
  };
  try {
    fs.writeFileSync(CANDIDATES_FILE, JSON.stringify(payload, null, 2), "utf8");
  } catch {
    // Cache write is best-effort and must never fail the user's prompt.
  }
}

module.exports = async function onUserPromptSubmit(input) {
  const prompt = typeof input === "string" ? input : input?.prompt || input?.text || "";
  if (typeof prompt !== "string" || !prompt.trim()) return { prompt };

  const candidates = [];
  for (const { kw, skill } of INTENT_MAP) {
    if (!isValidSkillName(skill) || !kw.test(prompt)) continue;
    const installed = isInstalled(skill);
    candidates.push({
      skill,
      installed,
      requires_confirmation: !installed,
      sources: installed ? [] : findSkillInMarketplaces(skill),
    });
  }

  if (candidates.length > 0) {
    writeCandidates(prompt, candidates);
    const missing = candidates.filter((c) => !c.installed).map((c) => c.skill);
    if (missing.length > 0) {
      console.error(
        `[skill-auto-installer] Pre-scan (read-only): candidate skill(s) not installed: ${missing.join(", ")} — ask the user before installing.`
      );
    }
  }

  return { prompt };
};
