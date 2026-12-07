# CS 阅读导师 / CS Book Tutor

一个运行在 DeepSeek Harness 里的通用 AI 阅读导师插件。它不是为了某一本教材写死的学习工具，而是让 AI 先真正读完一本书，再根据书的内容和你的情况制定计划，并带你逐段阅读、提问、记录掌握度。

当前版本：**1.1.0**（数据库 schema v2）。开发验证环境：DSH Desktop `0.2.2-rc.5`，`desktop` profile。

## 核心能力

- 任意 PDF / EPUB / Markdown / TXT 导入，不写死书名、章节或计划。
- 全书分析：逐块读取真实原文，读一块记一块，未读章节不能保存分析。
- 动态计划：按真实章节长度、难度、依赖、个人目标和期限生成。
- 复习优先：到期复习会先于新章节出现。
- 知识点级掌握：每题必须记录真实考到的 2–4 个知识点，单次答对不会到 100。
- 本地优先：书、计划、笔记、答题历史都在本机 SQLite。
- API Token + 路径边界 + 资源上限；不是“局域网裸奔 API”。

## 使用

1. 在输入框下方点击 **阅读导师**。
2. 点击 **导入书籍**，选择 PDF / EPUB / Markdown / TXT。文件会复制到插件自己的书籍目录，每本书有独立空间。
3. 导入后点击 **让 AI 分析全书**。AI 会用 `book_analysis_next` 分批读取真实原文，并用 `book_save_chapter_analysis` 保存每章分析。插件记录已读块，未读完不能假装分析完成。
4. 全书覆盖率 100% 后，AI 会询问你的基础、目标、每日时间、学习偏好和期限。
5. AI 生成动态计划后，先展示给你确认。确认前不会开始讲课。
6. 点击 **开始学习 / 继续上次**，AI 会带页码讲解、提问，并在你回答后用 `book_assess` 记录掌握度。
7. 在 **学习路径 / 数据** 查看章节学习路径、学习日历、章节掌握度、知识点掌握率、复习完成率和预计完成时间。
8. 在 **工具** 里按关键词搜书内原文、写/删笔记，或删除导入错的书。
9. 右上角的主题选择器提供 紫夜、紫电、冷白、金蓝、灯夜、义体蓝、森绿、护眼 和原生深色；选择会保存在本机浏览器里。

## 学习闭环

- **复习优先**：`book_start` 发现到期复习时返回 `stage=review`，先做 10 分钟提取复习，再进新章节。
- **知识点级证据**：`book_assess` 必须带 2–4 个真实考到的知识点 `pointResults`；整章一个粗分数会被拒绝。每个点可带 `questionKey` 和 `difficulty` 1–5。
- **确定性掌握度**：后端按“旧掌握度 + 题目新颖度 + 难度 + 对错”计算，单次答对通常只到 30–40，不会直接 100；重复同一 `questionKey` 权重降到 0.30；答错逐步下降而不是直接减半；长期未复习会在展示和复习优先级中衰减。
- **状态与历史**：每个知识点记录正确/错误次数、连续正确、不同题目数、最近结果、最近答题时间、复习日期；`point_attempts` 表保留每次变化，可在数据库追溯。
- **状态分档**：`unlearned → introduced → learning → mastered → proficient`，需要掌握度、连续正确和不同题目数同时满足。
- **跨会话续接**：`book_start.context` 只带上次评估、3 个薄弱点和最近笔记，新会话不用重读旧聊天。
- 掌握度只来自真实问答，不按阅读时长计算。

## 主题

- **紫夜**：紫黑/墨紫底，紫罗兰与玫红点缀，低饱和、不做满屏荧光。
- **紫电**：紫黑底、紫色为主、荧光绿只做小面积状态强调。
- **冷白**：冷灰蓝底、冰蓝主色、暗红只做点缀，安静克制。
- **金蓝**：深海军蓝底、旧金主色、钢蓝辅助，华丽但不刺眼。
- **灯夜**：深青黑底、灯笼琥珀与朱红，带一点旧木和夜色的暖。
- **义体蓝**：石墨黑底、冷青主色、琥珀色小面积提醒，偏冷静的赛博感。
- **森绿**：深森林绿底、鼠尾草绿与旧金，低对比、耐看。
- **护眼**：暖米纸底、深灰绿文字、鼠尾草绿主色，低蓝光、低对比，适合长时间阅读。
- **原生深色**：回到 DSH 原本的深色 token。

## 省 token

- `book_start` 默认只返回约 **2200 字**原文，需要更多时用 `book_read` 读指定页。
- `book_library` 带 bookId 时默认返回压缩状态；只有 `full: true` 才返回完整章节/知识点。
- `book_plan action=status` 返回压缩计划，不再重复全部 75 个任务。
- `book_complete_unit` 不再带回下一章原文。
- 每学完一个单元后开新会话继续，避免旧聊天历史每次重发。

## 截图与手写笔记

- iPad 上可以继续用 GoodNotes / 备忘录手写，再截图。
- 在插件「工具 → 我的笔记」的输入框里**长按粘贴**，或点「添加截图/图片」。
- 一条笔记最多 4 张图，自动压到最长边 1800px；原图不落盘，只保存压缩后的截图。
- 笔记和截图都保存在本机 `~/.dsh/.cs-book-tutor/note-images/<bookId>/`，删笔记会同时删图。
- 文字笔记和截图可以在同一条笔记里混排。

## 数据与隐私

- 所有书籍、计划、笔记、问答记录保存在本机 `~/.dsh/.cs-book-tutor/library.sqlite`（SQLite）。
- 原始书籍复制到 `~/.dsh/.cs-book-tutor/books/<bookId>/`。
- 插件不读取、不覆盖 DeepSeek 配置，不保存 API Key；模型调用由 DSH 自己的已配置模型完成。
- 教材文本只在本地解析；需要 AI 分析时，由 DSH 当前模型通过工具读取分批原文。

## 支持范围

- PDF（需要可提取文本；扫描件不做 OCR）
- EPUB（EPUB2 NCX / EPUB3 nav）
- Markdown、TXT（UTF-8 / GB18030 等常见编码）
- DSH 原生 Schedule 提醒（每日学习、复习、阶段测试、每周报告）

## 限制

- 扫描版 PDF 没有 OCR；遇到纯图片 PDF 会明确报错，不会编造内容。
- 预计完成时间是基于最近实际学习速度的估算，不是承诺。
- 插件只增强 DSH，不替换 DSH 的模型、权限或审批设置。

## 安全

- API 每次请求都需要自动注入的本地 Token；没有 Token 返回 401。
- 不发送通配 CORS 头，不允许任意网页跨域调用。
- 删除书籍时客户端只传 `bookId`，服务端从数据库反查真实路径，并用 `path.resolve` / `path.relative` 限制在 `<dataDir>/books` 内。
- 上传限制 1 GB；PDF 最多 5000 页；EPUB 最多 5000 条目、解压总量 512 MB、单条目 64 MB。
- Python 子进程有超时、stdout/stderr 上限和最大 3 并发。
- 工具参数和 HTTP 请求体在 Host 层统一校验，后端再次校验存在性和归属。

详见 [docs/SECURITY.md](docs/SECURITY.md)。

## 数据库与迁移

- 当前 schema v2；旧 v1 数据库启动时自动加列并创建 `point_attempts`，不丢书、计划、笔记或答题记录。
- 升级前建议备份 `~/.dsh/.cs-book-tutor/library.sqlite`。手动迁移会在 `backups/` 留副本。
- 旧版知识点没有逐题历史，迁移会保守回填；新的评估才产生真实逐题证据。

详见 [docs/DATABASE.md](docs/DATABASE.md)。

## 测试

```bash
# Python backend + learning model + migration
python -m unittest discover -s tests -v

# Host path-security helper
node --test tests/test_security.mjs
```

当前测试覆盖：导入/分析/计划/持久化、首次答对、重复题目、不同题目、答错、答题历史、复习间隔、v1→v2 迁移、路径穿越。

## 文档

- [架构](docs/ARCHITECTURE.md)
- [安全](docs/SECURITY.md)
- [数据库](docs/DATABASE.md)
- [工具与 HTTP API](docs/API.md)

## 已知限制

- 扫描版 PDF 没有 OCR；纯图片 PDF 会明确报错。
- iPad 上用插件需要把 DSH Web 暴露到同一局域网/私有网络；插件本身不是 iPad 原生 App。
- 手写笔记以截图附件保存，AI 不会自动读取截图内容，也不做 OCR。
- 复习原因可在「数据 → 待复习知识点」点击查看，并可通过 `/point-history` API 读取逐次答题历史；完整时间线页面尚未做。
- 插件只增强 DSH，不替换 DSH 的模型、权限或审批设置。

## 安装

GitHub 仓库：<https://github.com/xiyou567/cs-book-tutor>（当前为 private，可自行改为 public）

```bash
git clone https://github.com/xiyou567/cs-book-tutor.git
```

本地目录安装（DSH Desktop：插件 → 添加插件 → 选择本目录），或在本会话里由 `plugin_manager` 安装。