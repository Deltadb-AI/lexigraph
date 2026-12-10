import type { LlmConfig } from './config.js';

export interface GraphNode {
  name: string;
  type: string;
  description?: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  label?: string;
}

export interface ExtractedGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

function parseJsonObject(text: string): any {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('LLM did not return a JSON object');
  return JSON.parse(candidate.slice(start, end + 1));
}

export async function extractGraph(
  text: string,
  documentName: string,
  llm: LlmConfig,
  signal?: AbortSignal,
): Promise<ExtractedGraph> {
  const prompt = `你是知识图谱抽取器。请从文档片段中提取实体和关系。

文档名：${documentName}

文档片段：
${text.slice(0, 12_000)}

只返回 JSON，不要解释，不要 Markdown 代码块。格式：
{
  "nodes": [{"name": "实体名称", "type": "entity|concept|document", "description": "简短描述"}],
  "edges": [{"source": "源实体名称", "target": "目标实体名称", "label": "关系"}]
}

要求：
- edges 的 source/target 必须是 nodes 中出现的 name
- 只提取片段中明确存在的信息，不要臆测
- 实体名保持原文`;
  const response = await fetch(`${llm.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${llm.apiKey}`,
    },
    body: JSON.stringify({
      model: llm.model,
      temperature: 0.1,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal,
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 300);
    throw new Error(`LLM HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  const data: any = await response.json();
  const raw = String(data?.choices?.[0]?.message?.content || '');
  const parsed = parseJsonObject(raw);
  const nodes = (Array.isArray(parsed.nodes) ? parsed.nodes : [])
    .map((node: any) => ({
      name: String(node?.name || node?.label || '').trim(),
      type: ['entity', 'concept', 'document'].includes(String(node?.type)) ? String(node.type) : 'entity',
      description: node?.description ? String(node.description).slice(0, 500) : undefined,
    }))
    .filter((node: GraphNode) => Boolean(node.name));
  const nodeNames = new Set(nodes.map((node: GraphNode) => node.name));
  const edges = (Array.isArray(parsed.edges) ? parsed.edges : [])
    .map((edge: any) => ({
      source: String(edge?.source || '').trim(),
      target: String(edge?.target || '').trim(),
      label: edge?.label ? String(edge.label).slice(0, 200) : undefined,
    }))
    .filter((edge: GraphEdge) => edge.source && edge.target && nodeNames.has(edge.source) && nodeNames.has(edge.target));
  return { nodes, edges };
}
