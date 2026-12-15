export interface UploadedImage {
  id: string;
  file: File;
  originalDataUrl: string;
  processedDataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
  targetWidthCm: number;
  isProcessing: boolean;
  copies: number;
  balancedCopies: number;
  bgQuality: 'high' | 'fast';
  hasTransparency: boolean;
  previousDataUrl?: string; // versão antes de "Recriar com IA", para poder voltar
}

// Largura padrão do rolo DTF: 29 cm. Alturas prontas: 12 cm e A4 (21 cm).
export type PaperSize = '12cm' | 'A4' | 'custom';

export interface CanvasConfig {
  paperSize: PaperSize;
  widthMm: number;
  heightMm: number;
  dpi: number;
  paddingMm: number;
  spacingMm: number;
  rotateAllowed: boolean;
  fillMode: 'fill' | 'balanced' | 'manual';
  orderCode: string;   // código do pedido: vai no cabeçalho DTF (texto + código de barras)
  store: string;       // loja, no cabeçalho
  whiteLayer: boolean; // máscara Branco (TOYO 0024pc*) no contorno de cada adesivo
  varnishLayer: boolean; // máscara Verniz (TOYO 0044pc*)
}

export interface PackedItem {
  imageId: string;
  copyIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotated: boolean;
}

export const PAPER_SIZES: Record<Exclude<PaperSize, 'custom'>, { w: number; h: number }> = {
  '12cm': { w: 290, h: 120 },
  A4: { w: 290, h: 210 },
};
