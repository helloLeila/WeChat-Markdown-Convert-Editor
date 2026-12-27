export const SAMPLE_COVERS = new Map([
  ['cubesandbox', 'CubeSandbox 进程管理架构图'],
  ['draft-architecture', '草稿同步架构图'],
]);

// Unsplash License https://unsplash.com/license
// Original images https://images.unsplash.com/photo-{id}
const topics = [
  /写作|文章|阅读|读书|教育|学习|出版|笔记|writing|books?/i,
  /人工智能|科技|编程|代码|软件|模型|机器人|算法|芯片|开发|\b(ai|agent|code|llm|gpt)\b|ChatGPT/i,
  /工作|商业|管理|金融|投资|职场|团队|公司|经济|创业|business|finance/i,
  /户外|自然|旅行|旅游|风景|山水|徒步|环境|生态|travel|nature/i,
  /饮食|食物|健康|美食|营养|蔬菜|烹饪|食谱|food|diet/i,
];

const photos = [
  '1455390582262-044cdead277a',
  '1456324504439-367cee3b3c32',
  '1497633762265-9d179a990aa6',
  '1518770660439-4636190af475',
  '1555066931-4365d14bab8c',
  '1485827404703-89b55fcc595e',
  '1460925895917-afdab827c52f',
  '1521737711867-e3b97375f902',
  '1497366754035-f200968a6e72',
  '1470770841072-f978cf4d019e',
  '1464822759023-fed622ff2c3b',
  '1470071459604-3b5ec3a7fe05',
  '1490645935967-10de6ba17061',
  '1498837167922-ddd27525d352',
  '1512621776951-a57141f2eefd',
];

export function coverChoices(title, body) {
  const excerpt = body.slice(0, 2000);
  const groups = topics.map((pattern, index) => ({
    index,
    score: Number(pattern.test(title)) * 2 + Number(pattern.test(excerpt)),
  }));
  const offset = Array.from(title).reduce((sum, char) => sum + char.codePointAt(0), 0) % 3;
  const choices = groups.sort((a, b) => b.score - a.score).flatMap(({ index }) =>
    [0, 1, 2].map(step => photos[index * 3 + (offset + step) % 3])
  );
  for (const name of SAMPLE_COVERS.keys()) {
    if (body.includes(`](/assets/covers/${name}.jpg)`)) {
      choices.unshift(name);
      break;
    }
  }
  return choices;
}
