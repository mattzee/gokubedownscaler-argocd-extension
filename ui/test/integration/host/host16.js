// Harness host for Argo CD 3.3-3.4: React 16.14 and the globals Argo's
// ui/src/app/index.tsx sets there. There is no ReactJSXRuntime, so a stray
// jsx-runtime import in the bundle fails here.
import React from 'react';
import ReactDOM from 'react-dom';
import moment from 'moment';
import {installHarness, loadExtension} from './harness-core';

window.React = React;
window.ReactDOM = ReactDOM;
window.Moment = moment;

installHarness(el => ({
    render: element => ReactDOM.render(element, el),
    unmount: () => ReactDOM.unmountComponentAtNode(el)
}));
loadExtension();
