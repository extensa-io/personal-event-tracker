import { ObjectId } from 'mongodb';

export interface IPresentation {
  _id?: ObjectId;
  name: string;
  isActive: boolean;
  createdAt: Date;
}

export const DEFAULT_PRESENTATIONS = [
  'MongoDB Overview',
  'Data Modeling and Schema Design Patterns for MongoDB',
  'Simplify Data Processing with the MongoDB Aggregation Framework',
  'Creating Compelling Search Experiences: Exploring MongoDB\'s Advanced Search Features',
  'Data Modeling for RDBMS Professionals',
  'Moving Data to MongoDB with Relational Migrator',
  'From SQL to the MongoDB Query API',
  'Vector Search: Beginner to Pro',
  'Building RAG Apps Using MongoDB',
  'The A to Z of Building AI Agents',
];
