# 穷观学习 DSH 插件（qionguan-dsh-plugin）

把本机 **穷观学习** 的资料库、知识云与错题本接入 **DeepSeek Harness（DSH）** 的插件（npm 名 `@local/qionguan-learning`）。

- 当前版本：**2.2.0**
- 适用 DSH：`>= 0.4.0-rc.1`（学习日程日历使用 0.4.0-rc.2 的 Client Slot 接口）
- 已验证穷观学习：V2.5.2

## 功能

- **出题与审题**：`qg_practice`（出题 + 带参考资料的独立审题 + 答案自洽抽检）、`qg_review`（已有题目审题与修订）、`qg_knowledge`（知识点编写与独立审稿）
- **资料与错题**：`qg_library`（检索 / 上传 / 管理）、`qg_paper`（成卷整理并上传）、`qg_wrongbook`（读写穷观错题本）
- **公式与角标格式门禁**（2.1.1）：出题与审题时逐题检查「计算机/文字写法」的公式，不合规退回重出，并在结果中给出 `formatCheck`
- **学习日程日历**（2.2.0 新增）：`qg_schedule` + `client.js`，日历挂在对话页右上角工具区，按对话启用（默认隐藏）

## 安装

在 DSH 的 Plugins 中安装 / 启用本插件包；或使用插件压缩包（解压后的 `qionguan-dsh-plugin` 目录），在 Plugins 里指向该目录并重载插件。

## 文件说明

完整插件目录包括：

- `index.js`（Host 入口与工具注册）、`client.js`（学习日程日历客户端组件）
- `lib/`（library、documents、knowledge、practice、review、answer-check、math-format、study-schedule 等模块）
- `locale/`、`test/`、`package.json`、`cordis.patch.yml`、`THIRD_PARTY_NOTICES.md`、`icon.svg`
- `vendor/unpdf/`（第三方 MIT 库，用于本地 PDF 文本提取）
- `data/knowledge.json.gz`（由本机穷观学习 V2.5.2 内嵌知识数据提取的索引，仅随完整压缩包分发）

> 完整压缩包 `穷观学习-DSH插件-v2.2.0.zip` 约 1.6 MB，包含二进制文件（`data/knowledge.json.gz`）与第三方 `vendor/unpdf/`；仓库里放的是源码与文档。
