'use client';
import { getNimiShell } from '@nimiplatform/app-shell';
import { Button } from '@/components/ui/button';
import { webLanguage } from '@/lib/web-workspace-context';

export default function NimiModelConfig() {
  const zh = webLanguage() === 'zh';
  const openSlot = (slotId: 'main' | 'image' | 'embed') => {
    getNimiShell()?.openModelDrawer(slotId);
  };

  return (
    <section className="max-w-3xl space-y-5">
      <div className="space-y-2">
        <h2 className="text-xl font-semibold text-[#191919]">{zh ? 'AI 模型' : 'AI models'}</h2>
        <p className="text-sm text-[#525252]">
          {zh
            ? '通过 Nimi 选择用于写作、配图和图标/文档检索的模型。'
            : 'Choose models through Nimi. Writing creates and edits slides; images supply generated artwork; embeddings search icons and document notes.'}
        </p>
      </div>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#EDEEEF] bg-white p-4">
          <div className="space-y-0.5">
            <div className="font-medium text-[#191919]">{zh ? '写作与编辑' : 'Writing & Editing'}</div>
            <div className="text-sm text-[#525252]">{zh ? '生成大纲、幻灯片初稿与内容改写' : 'Outlines, slide drafts, and iterative edits'}</div>
          </div>
          <div className="flex items-center gap-2">
            <nimi-model-pill slot-id="main" />
            <Button variant="outline" size="sm" onClick={() => openSlot('main')}>{zh ? '配置' : 'Configure'}</Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#EDEEEF] bg-white p-4">
          <div className="space-y-0.5">
            <div className="font-medium text-[#191919]">{zh ? '生成图片' : 'Generated Images'}</div>
            <div className="text-sm text-[#525252]">{zh ? '为幻灯片生成配图与插画' : 'Slide artwork and illustrations'}</div>
          </div>
          <div className="flex items-center gap-2">
            <nimi-model-pill slot-id="image" />
            <Button variant="outline" size="sm" onClick={() => openSlot('image')}>{zh ? '配置' : 'Configure'}</Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#EDEEEF] bg-white p-4">
          <div className="space-y-0.5">
            <div className="font-medium text-[#191919]">{zh ? '图标与文档检索' : 'Icon & Document Search'}</div>
            <div className="text-sm text-[#525252]">{zh ? '为上传文档和图标库建立语义检索' : 'Embeddings for icons and uploaded documents'}</div>
          </div>
          <div className="flex items-center gap-2">
            <nimi-model-pill slot-id="embed" />
            <Button variant="outline" size="sm" onClick={() => openSlot('embed')}>{zh ? '配置' : 'Configure'}</Button>
          </div>
        </div>
      </div>
    </section>
  );
}
