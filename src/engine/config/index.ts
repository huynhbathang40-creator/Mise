// The one place the Health Score config is loaded and validated (ADR 0006). No other file holds a scoring constant.
import { healthScoreConfigSchema, type HealthScoreConfig } from '../../contracts/health-config.ts';
import raw from './health-score.json';

export const healthConfig: HealthScoreConfig = healthScoreConfigSchema.parse(raw);
