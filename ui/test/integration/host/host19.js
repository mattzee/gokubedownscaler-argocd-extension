// Harness host for Argo CD 3.5: React 19.2.6 and the globals Argo's
// ui/src/app/index.tsx sets there, including ReactJSXRuntime. createRoot is
// not on window.ReactDOM; the host mounts through react-dom/client itself.
import React from 'react';
import ReactDOM from 'react-dom';
import {createRoot} from 'react-dom/client';
import * as ReactJSXRuntime from 'react/jsx-runtime';
import moment from 'moment';
import {installHarness, loadExtension} from './harness-core';

window.React = React;
window.ReactDOM = ReactDOM;
window.ReactJSXRuntime = ReactJSXRuntime;
window.Moment = moment;

installHarness(el => createRoot(el));
loadExtension();
