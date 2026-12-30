import { buildImageAnalysisPrompt } from '../src/modules/ai/image-analysis-prompt';

describe('buildImageAnalysisPrompt', () => {
  it('throws when imageCount is zero', () => {
    expect(() => buildImageAnalysisPrompt(0)).toThrow();
  });

  it('does not throw for a single image', () => {
    expect(() => buildImageAnalysisPrompt(1)).not.toThrow();
  });

  it('mentions the exact image count', () => {
    const prompt = buildImageAnalysisPrompt(4);
    expect(prompt).toContain('4 images');
  });

  it('uses singular phrasing for exactly one image', () => {
    const prompt = buildImageAnalysisPrompt(1);
    expect(prompt).toContain('1 image');
    expect(prompt).not.toContain('1 images');
  });

  it('always labels image 1 as MAIN and the rest as SECONDARY', () => {
    const prompt = buildImageAnalysisPrompt(3);
    expect(prompt).toMatch(/Image 1 is the MAIN image/);
    expect(prompt).toMatch(/SECONDARY/);
  });

  it('includes product context when supplied', () => {
    const prompt = buildImageAnalysisPrompt(2, { productTitle: 'Stainless Kettle', category: 'Kitchen' });
    expect(prompt).toContain('Stainless Kettle');
    expect(prompt).toContain('Kitchen');
  });

  it('explicitly states no context was supplied when omitted', () => {
    const prompt = buildImageAnalysisPrompt(2);
    expect(prompt).toMatch(/No product context was supplied/);
  });

  it('forbids inventing specs not visible in the image', () => {
    const prompt = buildImageAnalysisPrompt(1);
    expect(prompt).toMatch(/do not invent product specifications/i);
  });

  it('forbids implying an Amazon compliance guarantee', () => {
    const prompt = buildImageAnalysisPrompt(1);
    expect(prompt).toMatch(/do not claim or imply/i);
    expect(prompt).toMatch(/guarantees amazon policy approval/i);
  });
});
