import { boolean, integer, jsonb, pgTable, serial, text, timestamp } from '~/pg-core/index.ts';
import { defineRelations } from '~/relations.ts';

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

export const relations = defineRelations({ users, posts, comments }, (r) => ({
	users: {
		posts: r.many.posts({ from: r.users.id, to: r.posts.authorId }),
	},
	posts: {
		author: r.one.users({ from: r.posts.authorId, to: r.users.id }),
		comments: r.many.comments({ from: r.posts.id, to: r.comments.postId }),
	},
	comments: {
		post: r.one.posts({ from: r.comments.postId, to: r.posts.id }),
	},
}));
