import type { DetailedHTMLProps, HTMLAttributes } from 'react';
import type {
  NimiModelPillElement,
  NimiModelPillIntrinsicProps,
  NimiShellElement,
  NimiShellIntrinsicProps,
  NimiStatusPillElement,
  NimiStatusPillIntrinsicProps,
} from '@nimiplatform/app-shell';

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'nimi-shell': DetailedHTMLProps<HTMLAttributes<NimiShellElement>, NimiShellElement> & NimiShellIntrinsicProps;
      'nimi-status-pill': DetailedHTMLProps<HTMLAttributes<NimiStatusPillElement>, NimiStatusPillElement> & NimiStatusPillIntrinsicProps;
      'nimi-model-pill': DetailedHTMLProps<HTMLAttributes<NimiModelPillElement>, NimiModelPillElement> & NimiModelPillIntrinsicProps;
    }
  }
}
