# Forma3D Studio

Web app leve 100% no navegador para transformar **1 ou várias imagens 2D** em **objetos 3D reais**, exportar para sites (`.GLB`, `.USDZ`, HTML embed com `<model-viewer>`) e visualizar em **tamanho físico real com a câmera (AR)**.

## Recursos
- **Volume 3D (Multi-Foto / Visual Hull):** cruza as silhuetas 2D (Signed Distance Fields + Surface Nets + suavização Taubin) de **todas as fotos enviadas** (2, 3, 4, 6, 8, 12+ ângulos) para esculpir o volume 3D real e empacota todas as fotos em um **Atlas de Textura PBR + Bump Map**.
- **Renderização Studio PBR:** iluminação de 3 pontos com rim light, sombra de contato macia, filtro anisotrópico 16x, micro-relevo superficial (`bumpMap`) e renderização sob demanda (0% GPU quando parado).
- **6 Modos 2D → 3D:**
  - **Volume 3D (Multi-Foto):** ativado automaticamente ao subir 2+ fotos de ângulos diferentes.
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
