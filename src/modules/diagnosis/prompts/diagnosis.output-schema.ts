// ** Packages **
import Joi from 'joi';

// ** Domain **
import { adviceFor } from '@/modules/diagnosis/domain/diagnosis-rules';
import {
  ACTION_IDS,
  ACTIONS_BY_CATEGORY,
  actionsFor,
  type DiagnosisActionId,
} from '@/modules/diagnosis/domain/action-catalog';

// ** Safety **
import { redact, toPlainText } from '@/modules/diagnosis/safety/redact-sensitive-data';
import { isUnsafeAdvice } from '@/modules/diagnosis/safety/unsafe-advice.guard';

// ** Types **
import {
  DIAGNOSIS_CATEGORIES,
  type Diagnosis,
  type DiagnosisFacts,
  type ParsedDiagnosis,
} from '@/types/diagnosis.types';

interface DiagnosisModelOutput {
  category: Diagnosis['category'];
  summary: string;
  action_ids?: DiagnosisActionId[];
  evidence_ids?: string[];
}

const diagnosisSchema = Joi.object<DiagnosisModelOutput>({
  category: Joi.string()
    .valid(...DIAGNOSIS_CATEGORIES)
    .required(),
  summary: Joi.string().trim().min(10).max(600).required(),
  action_ids: Joi.array()
    .items(Joi.string().valid(...ACTION_IDS))
    .max(3),
  evidence_ids: Joi.array()
    .items(Joi.string().pattern(/^failure_group_[1-9][0-9]*$/))
    .max(5),
}).options({ stripUnknown: true });

export const parseDiagnosis = (raw: string, facts?: DiagnosisFacts): ParsedDiagnosis => {
  const firstBrace = raw.indexOf('{');
  const lastBrace = raw.lastIndexOf('}');
  const json = raw.slice(firstBrace, lastBrace + 1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { diagnosis: null, problem: 'invalid_output' };
  }
  const result = diagnosisSchema.validate(parsed);
  if (result.error) return { diagnosis: null, problem: 'invalid_output' };
  const { value } = result;
  const evidenceIds = value.evidence_ids ?? [];
  const actionIds = value.action_ids ?? [];
  if (facts && evidenceIds.some((id) => Number(id.slice('failure_group_'.length)) > facts.failure_groups.length)) {
    return { diagnosis: null, problem: 'invalid_output' };
  }
  if (facts?.failures && !evidenceIds.length) return { diagnosis: null, problem: 'invalid_output' };
  if (facts?.failures && !actionIds.length) return { diagnosis: null, problem: 'invalid_output' };
  const allowedActions = ACTIONS_BY_CATEGORY[value.category];
  if (actionIds.some((id) => !allowedActions.includes(id))) {
    return { diagnosis: null, problem: 'invalid_output' };
  }
  const summary = redact(toPlainText(value.summary));
  if (summary.length < 3) return { diagnosis: null, problem: 'invalid_output' };
  if (isUnsafeAdvice(summary)) return { diagnosis: null, problem: 'unsafe_output' };
  const actions = actionIds.length ? actionsFor(actionIds) : adviceFor(value.category).actions;
  const diagnosis = { category: value.category, summary, actions };
  return { diagnosis, problem: null };
};
