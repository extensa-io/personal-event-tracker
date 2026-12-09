import { getEventStats } from '@/lib/stats';

export async function StatsContent({ fy, quarter, presenter }: { fy: string; quarter: string; presenter: string }) {
  const stats = await getEventStats(fy, quarter, presenter);

  return (
    <div className="space-y-6">
      {/* Summary Card */}
      <div className="bg-white rounded-xl p-6 border border-gray-100">
        <h2 className="text-lg font-semibold text-mongodb-evergreen mb-2">Summary</h2>
        <p className="text-sm text-mongodb-slate">
          Statistics for <span className="font-medium text-mongodb-evergreen">{stats.eventCount}</span> event{stats.eventCount !== 1 ? 's' : ''} (<span className="font-medium text-mongodb-evergreen">{stats.enablementPlanCount}</span> enablement plan{stats.enablementPlanCount !== 1 ? 's' : ''}) in {fy}{quarter !== 'All' ? ` ${quarter}` : ''}
          {stats.selectedPresenter && <> with sessions by <span className="font-medium text-mongodb-evergreen">{stats.selectedPresenter}</span></>}
        </p>
        {stats.selectedPresenter && (
          <p className="text-xs text-mongodb-slate mt-2">
            Attendance and survey scores cover matching events. Badge metrics cover only this presenter&apos;s sessions.
          </p>
        )}
      </div>

      {/* Average Metrics */}
      <div>
        <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4">Average Scores</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white rounded-xl p-6 border border-gray-100">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-12 h-12 bg-mongodb-green/10 rounded-lg flex items-center justify-center">
                <svg className="w-6 h-6 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                </svg>
              </div>
              <div>
                <p className="text-xs text-mongodb-slate uppercase tracking-wider">NPS</p>
                <p className="text-3xl font-bold text-mongodb-evergreen">{stats.nps}</p>
              </div>
            </div>
            <p className="text-xs text-mongodb-slate">Net Promoter Score</p>
          </div>

          <div className="bg-white rounded-xl p-6 border border-gray-100">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-12 h-12 bg-mongodb-green/10 rounded-lg flex items-center justify-center">
                <svg className="w-6 h-6 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
              </div>
              <div>
                <p className="text-xs text-mongodb-slate uppercase tracking-wider">CSAT</p>
                <p className="text-3xl font-bold text-mongodb-evergreen">{stats.csat}%</p>
              </div>
            </div>
            <p className="text-xs text-mongodb-slate">Customer Satisfaction</p>
          </div>

          <div className="bg-white rounded-xl p-6 border border-gray-100">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-12 h-12 bg-mongodb-green/10 rounded-lg flex items-center justify-center">
                <svg className="w-6 h-6 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M10.394 2.08a1 1 0 00-.788 0l-7 3a1 1 0 000 1.84L5.25 8.051a.999.999 0 01.356-.257l4-1.714a1 1 0 11.788 1.838L7.667 9.088l1.94.831a1 1 0 00.787 0l7-3a1 1 0 000-1.838l-7-3zM3.31 9.397L5 10.12v4.102a8.969 8.969 0 00-1.05-.174 1 1 0 01-.89-.89 11.115 11.115 0 01.25-3.762zM9.3 16.573A9.026 9.026 0 007 14.935v-3.957l1.818.78a3 3 0 002.364 0l5.508-2.361a11.026 11.026 0 01.25 3.762 1 1 0 01-.89.89 8.968 8.968 0 00-5.35 2.524 1 1 0 01-1.4 0zM6 18a1 1 0 001-1v-2.065a8.935 8.935 0 00-2-.712V17a1 1 0 001 1z"/>
                </svg>
              </div>
              <div>
                <p className="text-xs text-mongodb-slate uppercase tracking-wider">Better Equipped</p>
                <p className="text-3xl font-bold text-mongodb-evergreen">{stats.betterEquipped}%</p>
              </div>
            </div>
            <p className="text-xs text-mongodb-slate">Feel Better Equipped</p>
          </div>
        </div>
      </div>

      {/* Attendee Totals */}
      <div>
        <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4">Attendees</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white rounded-xl p-6 border border-gray-100">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-12 h-12 bg-mongodb-mint/50 rounded-lg flex items-center justify-center">
                <svg className="w-6 h-6 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M13 6a3 3 0 11-6 0 3 3 0 016 0zM18 8a2 2 0 11-4 0 2 2 0 014 0zM14 15a4 4 0 00-8 0v3h8v-3zM6 8a2 2 0 11-4 0 2 2 0 014 0zM16 18v-3a5.972 5.972 0 00-.75-2.906A3.005 3.005 0 0119 15v3h-3zM4.75 12.094A5.973 5.973 0 004 15v3H1v-3a3 3 0 013.75-2.906z" />
                </svg>
              </div>
              <div>
                <p className="text-xs text-mongodb-slate uppercase tracking-wider">Total</p>
                <p className="text-3xl font-bold text-mongodb-evergreen">{stats.attendees.total.toLocaleString()}</p>
              </div>
            </div>
            <p className="text-xs text-mongodb-slate">Attendance summed across matching events, not unique people</p>
          </div>
          <div className="bg-white rounded-xl p-6 border border-gray-100">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-12 h-12 bg-mongodb-mint/50 rounded-lg flex items-center justify-center">
                <svg aria-hidden="true" className="w-6 h-6 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
                </svg>
              </div>
              <div>
                <p className="text-xs text-mongodb-slate uppercase tracking-wider">Unique</p>
                <p className="text-3xl font-bold text-mongodb-evergreen">{stats.attendees.unique.toLocaleString()}</p>
              </div>
            </div>
            <p className="text-xs text-mongodb-slate">Distinct confirmed attendees across matching events; manual totals and badge-only records do not establish unique people.</p>
          </div>
          <div className="bg-white rounded-xl p-6 border border-gray-100">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-12 h-12 bg-mongodb-mint/50 rounded-lg flex items-center justify-center">
                <svg aria-hidden="true" className="w-6 h-6 text-mongodb-forest" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 3h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2z" />
                </svg>
              </div>
              <div>
                <p className="text-xs text-mongodb-slate uppercase tracking-wider">Hands-on</p>
                <p className="text-3xl font-bold text-mongodb-evergreen">{stats.attendees.handsOn.toLocaleString()}</p>
              </div>
            </div>
            <p className="text-xs text-mongodb-slate">Attendance summed once per event with at least one hands-on session; not unique people or verified lab completion.</p>
          </div>
        </div>
      </div>
      <div>
        <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4">Badges</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white rounded-xl p-6 border border-gray-100">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-12 h-12 bg-mongodb-mint/50 rounded-lg flex items-center justify-center">
                <svg className="w-6 h-6 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
                </svg>
              </div>
              <div>
                <p className="text-xs text-mongodb-slate uppercase tracking-wider">Badged Attendees</p>
                <p className="text-3xl font-bold text-mongodb-evergreen">{stats.attendees.badgedAttendees.toLocaleString()}</p>
              </div>
            </div>
            <p className="text-xs text-mongodb-slate">{stats.canonical ? 'Unique confirmed participants who earned badges' : 'Badged attendance occurrences across events'}</p>
          </div>

          <div className="bg-white rounded-xl p-6 border border-gray-100">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-12 h-12 bg-mongodb-mint/50 rounded-lg flex items-center justify-center">
                <svg className="w-6 h-6 text-mongodb-forest" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
              </div>
              <div>
                <p className="text-xs text-mongodb-slate uppercase tracking-wider">Total Badges</p>
                <p className="text-3xl font-bold text-mongodb-evergreen">{stats.attendees.totalBadges.toLocaleString()}</p>
              </div>
            </div>
            <p className="text-xs text-mongodb-slate">{stats.canonical ? 'Distinct person/badge achievements in scope' : 'Badges earned across matching sessions'}</p>
          </div>
        </div>
      </div>

      {/* Event totals and regional breakdown */}
      <div>
        <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4">Events by Region</h2>
        <div className="bg-white rounded-xl border border-gray-100 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  {['Region', 'Events', 'In Person', 'Virtual'].map((label, index) => (
                    <th key={label} scope="col" className={`px-6 py-3 text-xs font-medium text-mongodb-slate uppercase tracking-wider ${index === 0 ? 'text-left' : 'text-right'}`}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {stats.eventsByRegion.map(counts => (
                  <tr key={counts.region} className="hover:bg-gray-50 transition-colors">
                    <th scope="row" className="px-6 py-4 text-left text-sm font-medium text-mongodb-evergreen">{counts.region}</th>
                    {[counts.total, counts.inPerson, counts.virtual].map((count, index) => (
                      <td key={index} className="px-6 py-4 text-right text-sm text-mongodb-evergreen">{count.toLocaleString()}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-gray-50">
                <tr>
                  <th scope="row" className="px-6 py-3 text-left text-xs font-semibold text-mongodb-slate uppercase tracking-wider">Total</th>
                  {[stats.eventTotals.total, stats.eventTotals.inPerson, stats.eventTotals.virtual].map((count, index) => (
                    <td key={index} className="px-6 py-3 text-right text-sm font-semibold text-mongodb-evergreen">{count.toLocaleString()}</td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>

      {/* Session details for a selected presenter */}
      {stats.selectedPresenter && stats.sessionDetails && (
        <div>
          <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4">
            Sessions by {stats.selectedPresenter}
          </h2>
          {stats.sessionDetails.length === 0 ? (
            <div className="bg-white rounded-xl p-6 border border-gray-100 text-mongodb-slate text-sm">
              No sessions by {stats.selectedPresenter} match the selected filters.
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-gray-100 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                        Session
                      </th>
                      {['Presented', 'In Person', 'Virtual'].map(label => (
                        <th key={label} scope="col" className="px-6 py-3 text-right text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {stats.sessionDetails.map((s, i) => (
                      <tr key={i} className="hover:bg-gray-50 transition-colors">
                        <td className="px-6 py-4 text-sm text-mongodb-evergreen">
                          {s.presentationName}
                        </td>
                        {[s.timesPresented, s.inPerson, s.virtual].map((count, index) => (
                          <td key={index} className="px-6 py-4 whitespace-nowrap text-right text-sm text-mongodb-evergreen font-medium">
                            {count.toLocaleString()}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-gray-50">
                    <tr>
                      <td className="px-6 py-3 text-right text-xs font-semibold text-mongodb-slate uppercase tracking-wider">
                        Total
                      </td>
                      {[stats.presented.timesPresented, stats.presented.inPerson, stats.presented.virtual].map((count, index) => (
                        <td key={index} className="px-6 py-3 text-right text-sm font-semibold text-mongodb-evergreen">
                          {count.toLocaleString()}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Presenter Statistics */}
      {!stats.selectedPresenter && stats.presenterStats.length > 0 && (
        <div>
          <h2 className="text-sm font-semibold text-mongodb-slate uppercase tracking-wide mb-4">Session Statistics by Presenter</h2>
          <div className="bg-white rounded-xl border border-gray-100 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                      Presenter
                    </th>
                    <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                      Role
                    </th>
                    {['Presented', 'In Person', 'Virtual'].map(label => (
                      <th key={label} scope="col" className="px-6 py-3 text-right text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                        {label}
                      </th>
                    ))}
                    <th scope="col" className="px-6 py-3 text-right text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                      Total Attendees
                    </th>
                    <th scope="col" className="px-6 py-3 text-right text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                      Badged Attendees
                    </th>
                    <th scope="col" className="px-6 py-3 text-right text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                      Total Badges
                    </th>
                    <th scope="col" className="px-6 py-3 text-right text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                      Avg Badges/Session
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {stats.presenterStats.map((presenter, index) => (
                    <tr key={index} className="hover:bg-gray-50 transition-colors">
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="flex items-center">
                          <div className="flex-shrink-0 h-10 w-10 bg-mongodb-green/10 rounded-full flex items-center justify-center">
                            <span className="text-mongodb-forest font-semibold text-sm">
                              {presenter.name.split(' ').map(n => n[0]).join('')}
                            </span>
                          </div>
                          <div className="ml-4">
                            <div className="text-sm font-medium text-mongodb-evergreen">{presenter.name}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="px-2 py-1 inline-flex text-xs leading-5 font-semibold rounded-full bg-mongodb-mint text-mongodb-forest">
                          {presenter.role}
                        </span>
                      </td>
                      {[presenter.presented.timesPresented, presenter.presented.inPerson, presenter.presented.virtual].map((count, index) => (
                        <td key={index} className="px-6 py-4 whitespace-nowrap text-right text-sm text-mongodb-evergreen font-medium">
                          {count.toLocaleString()}
                        </td>
                      ))}
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm text-mongodb-evergreen font-medium">
                        {presenter.totalAttendees.toLocaleString()}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm text-mongodb-evergreen font-medium">
                        {presenter.badgedAttendees.toLocaleString()}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm text-mongodb-evergreen font-medium">
                        {presenter.totalBadges.toLocaleString()}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm text-mongodb-evergreen font-medium">
                        {presenter.avgBadgesPerSession}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {stats.eventCount === 0 && (
        <div className="text-center py-16">
          <div className="w-16 h-16 mx-auto mb-4 bg-mongodb-mint rounded-full flex items-center justify-center">
            <svg className="w-8 h-8 text-mongodb-forest" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
            </svg>
          </div>
          <p className="text-mongodb-slate">No events found for the selected filters.</p>
        </div>
      )}
    </div>
  );
}
