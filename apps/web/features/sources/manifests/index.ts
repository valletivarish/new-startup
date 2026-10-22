import type { SourceManifest } from '../contract';
import typed from './typed';
import resume from './resume';
import csv from './csv';
import link from './link';
import careers from './careers';
import zoho from './zoho';
import api from './api';

/** Every way people get onto a job. A new source: add its file here, one line. */
export const manifests: SourceManifest[] = [typed, resume, csv, link, careers, zoho, api];
