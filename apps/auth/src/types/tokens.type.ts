import { z } from 'zod/v4';

export const tokensSchema = z.object({
	accessToken: z.string(),
	refreshToken: z.string().optional(),
});

export type Tokens = z.infer<typeof tokensSchema>;
