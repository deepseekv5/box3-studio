import { useMemo } from 'react';
import {
  Box3Scene,
  createScenePlayer,
  type Box3SceneConfig,
  type Box3SceneData,
  type Box3SceneProps,
} from '@boxplay/box3';
import './index.css';

/** 由 Box3 Studio「方块搭建」写出的场景文件。 */
type SceneFile = {
  id: string;
  name: string;
  layout: unknown;
  config?: Box3SceneConfig;
};

const files = import.meta.glob('./scenes/*.scene.json', { eager: true }) as Record<
  string,
  { default: SceneFile }
>;

const scenes = Object.values(files)
  .map((m) => m.default)
  .sort((a, b) => a.id.localeCompare(b.id));

const loadScenes: Record<string, () => Box3SceneData> = Object.fromEntries(
  scenes.map((s): [string, () => Box3SceneData] => [
    s.id,
    () => ({ layout: s.layout as never, config: s.config ?? {} }),
  ]),
);

export default function App() {
  const player = useMemo(() => createScenePlayer(), []);

  if (!scenes.length) {
    return (
      <div className="empty">
        <h1>Box3 Studio</h1>
        <p>还没有场景。请在客户端的「方块搭建」里新建一个场景并保存，再回来预览。</p>
      </div>
    );
  }

  const index: Box3SceneProps['index'] = {
    entry: scenes[0].id,
    maps: scenes.map((s) => ({ id: s.id, name: s.name || s.id })),
  };

  return (
    <div className="scene-root">
      <Box3Scene index={index} loadScenes={loadScenes} player={player} />
    </div>
  );
}