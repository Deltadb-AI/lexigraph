# Lexigraph 产品说明

Lexigraph 是一个本地优先的知识库与知识图谱引擎。

## 检索

默认使用 SQLite FTS5 与 BM25，不依赖 embedding。中文通过字符二元组建立索引。

## 图谱

配置 OpenAI-compatible LLM 后，可以从文档片段中抽取实体和关系，并通过图邻域扩展检索结果。

## 部署

支持命令行、HTTP API 和嵌入式 Node.js SDK。默认数据存储为本地文件，也可以接入 S3 兼容对象存储。
