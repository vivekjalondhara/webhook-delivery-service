// ** Domain **
import { ruleDiagnosis } from '@/modules/diagnosis/domain/diagnosis-rules';
import { ACTIONS_BY_CATEGORY } from '@/modules/diagnosis/domain/action-catalog';

// ** Types **
import type { DiagnosisProvider } from '@/types/diagnosis.types';

export const fakeProvider: DiagnosisProvider = {
  name: 'fake',
  model: 'fake-rules-v1',
  complete: ({ facts }) => {
    const diagnosis = ruleDiagnosis(facts);
    const action_ids = ACTIONS_BY_CATEGORY[diagnosis.category];
    return Promise.resolve(
      JSON.stringify({
        category: diagnosis.category,
        summary: diagnosis.summary,
        action_ids,
        evidence_ids: ['failure_group_1'],
      }),
    );
  },
};
