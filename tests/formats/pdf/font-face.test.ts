/**
 * @fileoverview `fontFace`: bold, italic, and math read from a font's PostScript name. The
 * names are ones real PDFs embed or TeX's font maps list, with the face each font has.
 * @module tests/formats/pdf/font-face.test
 */
import { describe, expect, it } from 'vitest';
import { fontFace } from '../../../src/formats/pdf/font-face.js';
import { expectLinear } from '../../linear.js';

/** The names whose reading is not `face`, each with the reading it got. */
function misread(names: string[], face: { bold?: true; italic?: true; math?: true }): string[] {
  return names.flatMap((name) => {
    const { bold, italic, math } = fontFace(name);
    return bold === !!face.bold && italic === !!face.italic && math === !!face.math
      ? []
      : [`${name}: ${[bold && 'bold', italic && 'italic', math && 'math'].filter(Boolean)}`];
  });
}

describe('fontFace', () => {
  describe('TeX’s families', () => {
    it('reads their bold faces', () => {
      const names = [
        // Computer Modern
        ...['GMQWKB+CMBX8', 'CMBX12', 'CMB10', 'CMSSBX10', 'CMSSDC10', 'LCMSSB8', 'HFBRBX10'],
        // Its T1 and TS1 encodings
        ...['XKQXSO+SFBX1000', 'SFRB1000', 'SFSX0900', 'SFXC1200', 'SFSSDC10', 'ecbx1095'],
        ...['LMRoman10-Bold', 'LMRomanDemi10-Regular', 'LMSansDemiCond10-Regular', 'WNCYB10'],
        ...['rtxb', 'Rpxb', 't1xbtt', 'TeXGyreTermesX-Bold', 'LinLibertineTB', 'LinLibertineTZ'],
        // Berry's scheme, and the PostScript names of the fonts it names
        ...['ptmb7t', 'phvb8r', 'pagd8r', 'phvb8rn', 'putb8a'],
        ...['NimbusRomNo9L-Medi', 'NimbusSanL-Bold', 'URWGothicL-Demi', 'URWPalladioL-Bold'],
      ];
      expect(misread(names, { bold: true })).toEqual([]);
    });

    it('reads their italic and slanted faces', () => {
      const names = [
        ...['CMTI10', 'CMSL10', 'CMSSI10', 'CMSSQI8', 'CMITT10', 'CMSLTT10', 'HFBRSL10'],
        ...['SFTI1000', 'SFSL1000', 'SFSI0800', 'SFSC1000', 'SFIT1000', 'ecti1000', 'tcsl0900'],
        ...['LMRoman10-Italic', 'LMRomanSlant10-Regular', 'LMSans10-Oblique', 'WNCYI10'],
        ...['Rpxi', 'rtxi', 'LinLibertineTI', 'LinLibertineMTO', 'ptmri7t', 'phvro8r'],
        ...['NimbusRomNo9L-ReguItal', 'NimbusMonL-ReguObli', 'URWPalladioL-Ital'],
      ];
      expect(misread(names, { italic: true })).toEqual([]);
    });

    it('reads their bold italic faces', () => {
      const names = [
        ...['CMBXTI10', 'CMBXSL10', 'SFBI1000', 'SFBL1000', 'SFOC1000', 'SFSO1000'],
        ...['LMRoman10-BoldItalic', 'LMRomanDemi10-Oblique', 'LMRomanSlant10-Bold'],
        ...['rtxbi', 'Rpxbi', 'LinLibertineTBI', 'LinLibertineTZI', 'ptmbi8r', 'phvbo8r'],
        ...['NimbusRomNo9L-MediItal', 'NimbusMonL-BoldObli', 'URWGothicL-DemiObli'],
      ];
      expect(misread(names, { bold: true, italic: true })).toEqual([]);
    });

    it('reads their math fonts, the bold ones as bold', () => {
      const math = [
        ...['CMMI10', 'CMSY10', 'CMEX10', 'HFBRMI10', 'MSAM10', 'MSBM7', 'EUFM10', 'EURM10'],
        ...['EUEX10', 'LASY10', 'txmia', 'Pxsy', 'txexs', 'rtxmi', 'NewTXMI', 'NewTXMI7'],
        ...['BBOLD10', 'PazoMathBlackboardBold'],
      ];
      expect(misread(math, { math: true })).toEqual([]);
      const bold = ['CMMIB10', 'CMBSY10', 'EUFB10', 'EURB10', 'txbmia', 'rtxbmi', 'NewTXBMI'];
      expect(misread(bold, { bold: true, math: true })).toEqual([]);
    });

    it('leaves their regular and upright faces regular', () => {
      const names = [
        ...['CMR10', 'CMSS10', 'CMTT10', 'CMCSC10', 'CMU10', 'CMBR10', 'HFBR10', 'CMFIB8'],
        // The size is not a weight: 8 pt, not 800.
        ...['SFRM0800', 'SFRM0700', 'SFTT0900', 'SFCC1000', 'SFUI1000', 'SFORM1000', 'SFBMR10'],
        ...['LMRoman10-Regular', 'LMRomanCaps10-Regular', 'LMRomanUnsl10-Regular'],
        ...['rtxr', 'Rpxsc', 't1xtt', 'LinLibertineT', 'LinLibertineIT', 'ptmr8r', 'pplrc7t'],
        ...['NimbusRomNo9L-Regu', 'URWPalladioL-Roma', 'URWGothicL-Book', 'CharterBT-Roman'],
      ];
      expect(misread(names, {})).toEqual([]);
    });
  });

  describe('other names', () => {
    it('reads a style written out or abbreviated', () => {
      const bold = [
        ...['Arial-BoldMT', 'Times New Roman,Bold', 'Avenir-Black', 'HelveticaNeue-Heavy'],
        ...['HelveticaNeueLTStd-Bd', 'HelveticaNeueLTStd-BdCn', 'HelveticaNeueLTStd-Hv'],
        ...['HelveticaNeueLTStd-Md', 'HelveticaNeueLTStd-MdEx', 'Gotham-Medium'],
        ...['ArnoPro-Smbd', 'ArnoPro-SmbdSubhead', 'MyriadPro-Semibold2', 'MuseoSans-700'],
        ...['AdvOT83f7eb24.B', 'AdvOT83f7eb24.B+fb', 'AdvOpti-B', 'Advt93-b', 'OpenSans-Extrabold'],
        // Medium in the family's part of the name.
        ...['GothamMedium', 'FormataMedium', 'MetaPlusMedium-Roman'],
      ];
      expect(misread(bold, { bold: true })).toEqual([]);
      const italic = [
        ...['TimesNewRomanPS-ItalicMT', 'Univers,Italic', 'Avenir-Oblique', 'MinionPro-It'],
        ...['MinionPro-It14', 'KDJFMEMinionProIt', 'MyriadPro-LightIt', 'HelveticaNeueLTStd-LtIt'],
        ...['HelveticaNeueLTStd-CnO', 'UniversLTStd-Obl', 'UniversLTStd-LightObl'],
        ...[
          'AdvTT94c8263f.I',
          'AdvTT94c8263f.I+20',
          'AdvOpti-I',
          'NewBaskerville-Italic-Identity-H',
        ],
      ];
      expect(misread(italic, { italic: true })).toEqual([]);
      const both = [
        ...['Arial-BoldItalicMT', 'MyriadPro-SemiboldIt', 'HelveticaNeueLTStd-BdIt'],
        ...['HelveticaNeueLTStd-BdCnO', 'MuseoSans-700Italic', 'AvenirLTStd-MediumOblique'],
        ...['AdvTT95fa3ef6.BI', 'AdvOpti-BI'],
      ];
      expect(misread(both, { bold: true, italic: true })).toEqual([]);
    });

    it('reads no style into a family name, a hash, or a small-caps scale', () => {
      const names = [
        ...['AdvTTa84ba16c', 'AdvOT2c8ce45b', 'AdvPSA5BD', 'AdvP4C4E51', 'ArialMT', 'Helvetica'],
        // Small caps InDesign scales to 70% of the size.
        ...['Lato-Regular-SC700', 'MuseoSans-500', 'HelveticaNeueLTStd-Lt', 'UniversLTStd-Cn'],
        ...['PalatinoLinotype', 'ITCKabel-Book', 'HelveticaNeue-Roman', 'OpenSans-Light', ''],
      ];
      expect(misread(names, {})).toEqual([]);
    });

    it('reads a name in time linear in its length', async () => {
      for (const unit of ['Demi', 'B', '-Cn', 'ptmb', '-7', 'CM', '-Bd9'])
        await expectLinear(
          (n) => unit.repeat(n / unit.length),
          (name) => fontFace(name),
          { from: 5_000, to: 320_000 },
        );
    });
  });
});
