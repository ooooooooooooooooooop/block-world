---
name: blockworld-windows-shell
description: Use whenever writing or running PowerShell, Python, Node, or Git Bash commands with Chinese paths (方块世界/方块长沙) or Unicode output on Windows 11.
---

# Block World Windows Shell、编码与中文路径安全规范

本项目路径包含中文（`方块世界\方块长沙`），且运行环境混用 Windows PowerShell 5.1、Git Bash (MSYS2) 与原生 Windows Python/Node。遵守以下 6 条可消除 95%+ 环境报错：

## 1. PowerShell 5.1 语法红线
- **禁用 `&&` 与 `||`**（Windows PowerShell 5.1 报 `The token '&&' is not a valid statement separator`）：改用 `;` 并显式检查 `$LASTEXITCODE`。
- **禁用 POSIX 命令及参数**（如 `head -n`、`tail -n`、`rm -rf`、`grep -rn`）：改用 `Select-Object -First/-Last`、`Remove-Item -Recurse -Force`、`Select-String` 或直接调用 `rg` / `python -B`。

## 2. `.ps1` 必须 UTF-8 带 BOM（或纯 ASCII），`.json`/`.md`/`.mjs` 必须 UTF-8 无 BOM
- **Windows PowerShell 5.1 读取无 BOM 的 UTF-8 `.ps1` 时会按系统代码页（GBK/CP936）解码**，把 `方块世界\方块长沙` 错解成 `鏂瑰潡涓栫晫\鏂瑰潡闀挎矙` 并报「找不到路径」！
  - 含中文路径或非 ASCII 字符的 `.ps1` 脚本：**必须写入 UTF-8 with BOM（`EF BB BF`，Python 用 `encoding='utf-8-sig'`）**，并通过 `powershell -NoProfile -ExecutionPolicy Bypass -File <path.ps1>` 运行。
- **JSON、Markdown、JS/MJS/PY 源码**：**必须严格写入 UTF-8 无 BOM**（Python 用 `encoding='utf-8'`，绝不用 PowerShell 5.1 默认 `Out-File` / `Set-Content -Encoding UTF8`，因为 PS 5.1 的 `-Encoding UTF8` 会加 BOM！写 JSON 请一律用 Python `encoding='utf-8'` 或 Node `fs.writeFileSync(..., 'utf8')` 或 `[System.IO.File]::WriteAllText($path, $text, [System.Text.UTF8Encoding]::new($false))`）。

## 3. 严禁在 Bash 中用双引号内联 PowerShell `$var`，也避免在 `.ps1` 里堆多行 `python -c`
- 在 Git Bash 里写 `powershell -Command "$d='...'; foreach($n in ...)..."` 时，Bash 会先展开并吃掉 `$d`、`$n`，导致 PowerShell 报 `foreach 后面缺少变量名称`。
- **正确做法**：凡含 PowerShell 变量或复杂逻辑，一律写 `.ps1` 文件（UTF-8 with BOM），再调用 `powershell -NoProfile -ExecutionPolicy Bypass -File <path.ps1>`；若 `.ps1` 需调用含中文/引号/f-string 的 Python 逻辑，**直接写同目录独立 `.py` 文件并用 `python -B script.py` 调用**（不要往 `python -c "..."` 里塞多行嵌套引号，极易触发 `SyntaxError`）。

## 4. 严禁把 Git Bash `/tmp/...` 路径传给原生 Windows Python / Node
- Git Bash 把 `/tmp/foo.json` 映射到 `C:\Users\<user>\AppData\Local\Temp\foo.json`，而原生 Windows `python.exe` / `node.exe` 把 `'/tmp/foo.json'` 解析为 `C:\tmp\foo.json`，必报 `FileNotFoundError: '/tmp/...'`！
- **正确做法**：一律使用工作区下相对路径（如 `out/summary.json`）或 Windows 真实临时目录（PowerShell `$env:TEMP`、Python `tempfile` / `os.environ['TEMP']`、Bash `cygpath -w` / `"$TEMP"`）。

## 5. Python Windows GBK/CP936 控制台防崩溃
- Windows 默认管道/控制台代码页为 GBK（CP936），直接 `print('✓ 五一广场 → ...')` 会抛出 `UnicodeEncodeError: 'gbk' codec can't encode`！
- **正确做法**：
  1. 在 Python 脚本入口配置 UTF-8 输出：
     ```python
     import sys
     for _s in (sys.stdout, sys.stderr):
         if _s is not None and hasattr(_s, "reconfigure"):
             _s.reconfigure(encoding="utf-8", errors="replace")
     ```
  2. 在 `.ps1` 调用 Python 前可同时设置 `$env:PYTHONUTF8 = '1'` 与 `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)`。

## 6. 路径引用与 `mklink` 替代
- 含中文路径在命令中一律用双引号包裹；不要在 Git Bash 里调用 `cmd //c "mklink /J ..."`（中文编码与路径转换极易报「文件名、目录名或卷标语法不正确」），链接 `node_modules` 请直接用 `node scripts/ops/worktree-bootstrap.mjs`。
