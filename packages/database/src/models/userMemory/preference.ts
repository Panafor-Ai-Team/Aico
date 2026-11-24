import { and, desc, eq } from 'drizzle-orm';

import type { NewUserMemoryPreference } from '../../schemas';
import { userMemories, userMemoriesPreferences } from '../../schemas';
import type { LobeChatDatabase } from '../../type';
import { modelForVector } from './vectorModel';

export class UserMemoryPreferenceModel {
  private userId: string;
  private db: LobeChatDatabase;

  constructor(db: LobeChatDatabase, userId: string) {
    this.userId = userId;
    this.db = db;
  }

  private memoryWhere(table: { userId: any }) {
    return eq(table.userId, this.userId);
  }

  create = async (params: Omit<NewUserMemoryPreference, 'userId'>) => {
    const [result] = await this.db
      .insert(userMemoriesPreferences)
      .values({
        ...params,
        embeddingModel: modelForVector(params.conclusionDirectivesVector, params.embeddingModel),
        userId: this.userId,
      })
      .returning();

    return result;
  };

  delete = async (id: string) => {
    return this.db.transaction(async (tx) => {
      const preference = await tx.query.userMemoriesPreferences.findFirst({
        where: and(eq(userMemoriesPreferences.id, id), this.memoryWhere(userMemoriesPreferences)),
      });

      if (!preference || !preference.userMemoryId) {
        return { success: false };
      }

      // Delete the base user memory (cascade will handle the preference)
      await tx
        .delete(userMemories)
        .where(and(eq(userMemories.id, preference.userMemoryId), this.memoryWhere(userMemories)));

      return { success: true };
    });
  };

  deleteAll = async () => {
    return this.db.delete(userMemoriesPreferences).where(this.memoryWhere(userMemoriesPreferences));
  };

  query = async (limit = 50) => {
    return this.db.query.userMemoriesPreferences.findMany({
      limit,
      orderBy: [desc(userMemoriesPreferences.createdAt)],
      where: this.memoryWhere(userMemoriesPreferences),
    });
  };

  findById = async (id: string) => {
    return this.db.query.userMemoriesPreferences.findFirst({
      where: and(eq(userMemoriesPreferences.id, id), this.memoryWhere(userMemoriesPreferences)),
    });
  };

  update = async (id: string, value: Partial<NewUserMemoryPreference>) => {
    return this.db
      .update(userMemoriesPreferences)
      .set({
        ...value,
        embeddingModel: modelForVector(value.conclusionDirectivesVector, value.embeddingModel),
        updatedAt: new Date(),
      })
      .where(and(eq(userMemoriesPreferences.id, id), this.memoryWhere(userMemoriesPreferences)));
  };
}
