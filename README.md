# Forma3D Studio

Web app leve 100% no navegador para transformar **1 ou várias imagens 2D** em **objetos 3D reais**, exportar para sites (`.GLB`, `.USDZ`, HTML embed com `<model-viewer>`) e visualizar em **tamanho físico real com a câmera (AR)**.

## Recursos
- **Multi-Foto Ilimitado:** suba 1 ou quantas fotos quiser (Frente, Verso, Laterais, Topo, Base, ângulos 3/4 ou fotos 360°).
- **5 Modos 2D → 3D:**
  - **Caixa 3D (Foto):** detecta automaticamente 7 cantos em perspectiva e desentorta Frente, Lateral e Topo por homografia projetiva (suporta 1 foto 3/4, 2 fotos 3/4 ou até 6 faces planas).
  - **Extrusão 3D:** rastreamento de contorno Marching Squares + furos + frente/verso com 2 fotos + proteção contra mordidas no branco (Fecho Convexo + Antihalo).
  - **Relevo 2.5D:** malha 3D sólida (*watertight*) gerada a partir da luminosidade.
  - **Revolução 360°:** torno 3D para garrafas/vasos/produtos com costura panorâmica automática de N fotos.
  - **Display:** quadro, caixa 6 faces, placa arredondada ou **Prisma 3D de N lados** (1 foto por face).
- **Tamanho Físico Real (cm) & AR:** 1 unidade = 1 metro no `.GLB`/`.USDZ`, grade de 10 cm, referência de escala e `<model-viewer ar ar-scale="fixed">` + modo Câmera ao Vivo.

## Rodar localmente
```bash
npm install
npm run dev
```
