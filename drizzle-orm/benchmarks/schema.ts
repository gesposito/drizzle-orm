import { int, mysqlTable, text as mysqlText, timestamp as mysqlTimestamp, varchar } from '~/mysql-core/index.ts';
import { boolean, integer, jsonb, pgTable, serial, text, timestamp } from '~/pg-core/index.ts';
import { relations } from '~/relations.ts';
import { integer as sqliteInteger, sqliteTable, text as sqliteText } from '~/sqlite-core/index.ts';

export const users = pgTable('users', {
	id: serial('id').primaryKey(),
	name: text('name').notNull(),
	email: text('email').notNull(),
	bio: text('bio'),
	age: integer('age').notNull(),
	verified: boolean('verified').notNull().default(false),
	role: text('role').notNull().default('member'),
	invitedBy: integer('invited_by'),
	settings: jsonb('settings').$type<{ theme: string; locale: string }>(),
	createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const posts = pgTable('posts', {
	id: serial('id').primaryKey(),
	authorId: integer('author_id').notNull().references(() => users.id),
	title: text('title').notNull(),
	body: text('body').notNull(),
	published: boolean('published').notNull().default(false),
	createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const comments = pgTable('comments', {
	id: serial('id').primaryKey(),
	postId: integer('post_id').notNull().references(() => posts.id),
	authorId: integer('author_id').notNull().references(() => users.id),
	body: text('body').notNull(),
	createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
	posts: many(posts),
}));

export const postsRelations = relations(posts, ({ one, many }) => ({
	author: one(users, { fields: [posts.authorId], references: [users.id] }),
	comments: many(comments),
}));

export const commentsRelations = relations(comments, ({ one }) => ({
	post: one(posts, { fields: [comments.postId], references: [posts.id] }),
	author: one(users, { fields: [comments.authorId], references: [users.id] }),
}));

export const pgSchema = { users, posts, comments, usersRelations, postsRelations, commentsRelations };

export const mysqlUsers = mysqlTable('users', {
	id: int('id').primaryKey().autoincrement(),
	name: varchar('name', { length: 255 }).notNull(),
	email: varchar('email', { length: 255 }).notNull(),
	bio: mysqlText('bio'),
	age: int('age').notNull(),
	createdAt: mysqlTimestamp('created_at').notNull().defaultNow(),
});

export const sqliteUsers = sqliteTable('users', {
	id: sqliteInteger('id').primaryKey({ autoIncrement: true }),
	name: sqliteText('name').notNull(),
	email: sqliteText('email').notNull(),
	bio: sqliteText('bio'),
	age: sqliteInteger('age').notNull(),
	verified: sqliteInteger('verified', { mode: 'boolean' }).notNull().default(false),
	createdAt: sqliteInteger('created_at', { mode: 'timestamp' }).notNull(),
});
